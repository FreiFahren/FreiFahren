import type { CityConfig } from '@freifahren/cities'
import type { PushMessage, PushPresenceInput, PushSubscriptionInput } from '@freifahren/contracts/push-notifications'
import type { Logger } from '@freifahren/worker-kit/logger'
import type { StoredReport } from '@freifahren/worker-kit/report-delivery'
import { and, count, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm'

import { AppError } from '../../common/errors'
import { type DbConnection, pushSubscriptions } from '../../db'
import type { TransitNetworkDataService } from '../transit/transit-network-data-service'
import type { Station } from '../transit/types'

import { asLastOfSession, digestMessage, reportMessage, testMessage } from './messages'
import type { PushStats } from './push-analytics'
import { createPushSender, type PushResult } from './web-push'

type Subscription = typeof pushSubscriptions.$inferSelect
type Target = Pick<Subscription, 'endpoint' | 'p256dh' | 'auth' | 'language'>
type Waiting = { device: Subscription; reports: StoredReport[]; dueAt: number }

// Notifications reach a device for this long after the app was closed.
export const NOTIFY_AFTER_CLOSE_MS = 30 * 60_000
// An open app reports in every minute. If it stops, it was closed without saying so, as when iOS
// ends an app swiped away in the app switcher.
const OPEN_APP_SILENCE_MS = 2 * 60_000
// Workers open at most six connections at a time.
const CONCURRENT_SENDS = 6
// D1 binds at most 100 parameters per query.
const DELETE_BATCH_SIZE = 100
// Results are saved after each group, so a crash repeats at most this many pushes. Leaves room for the
// other parameters of the update.
const SEND_BATCH_SIZE = 90
export const MAX_PUSHES_PER_SESSION = 4
// The wait before the next push, by how many the session already had. Berlin p90 is 18 reports per 30
// minutes, and growing gaps spread the pushes over the whole window. The first one waits only after a
// failed attempt.
export const PUSH_GAPS_MS = [5 * 60_000, 5 * 60_000, 10 * 60_000, 10 * 60_000]

const SESSION_RESET = { lastPushAt: null, pushesThisSession: 0, coveredUntil: null }

const pick = <T>(items: T[]): T => items[Math.floor(Math.random() * items.length)]

export const pruneStalePushSubscriptions = async (db: DbConnection, now: number = Date.now()): Promise<void> => {
    await db.delete(pushSubscriptions).where(lt(pushSubscriptions.lastSeenAt, new Date(now - NOTIFY_AFTER_CLOSE_MS)))
}

export class PushNotificationsService {
    constructor(
        private readonly dependencies: {
            db: DbConnection
            transitNetworkDataService: TransitNetworkDataService
            logger: Logger
            // Undefined turns push notifications off.
            publicKey: string | undefined
            capture: (event: PushStats) => Promise<void>
            authorize: (pushService: string) => Promise<string>
            city: CityConfig
        }
    ) {}

    get publicKey(): string | null {
        return this.dependencies.publicKey ?? null
    }

    async subscribe({ endpoint, keys, language }: PushSubscriptionInput): Promise<void> {
        const settings = { ...keys, language }
        await this.dependencies.db
            .insert(pushSubscriptions)
            .values({
                endpoint,
                ...settings,
                appOpen: true,
                lastSeenAt: new Date(),
                stateAt: new Date(0),
                ...SESSION_RESET,
            })
            .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { ...settings, ...SESSION_RESET } })
    }

    async unsubscribe(endpoint: string): Promise<void> {
        await this.dependencies.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint))
    }

    async updatePresence({ endpoint, appOpen, at }: PushPresenceInput): Promise<boolean> {
        const { db } = this.dependencies
        const now = Date.now()
        const stateAt = new Date(Math.min(at, now))
        // A batch runs without other writes in between, and the state write stays conditional, so an older
        // open/closed state never overwrites a newer one. Last seen is refreshed either way.
        const [seen] = await db.batch([
            db
                .update(pushSubscriptions)
                .set({ lastSeenAt: new Date(now) })
                .where(eq(pushSubscriptions.endpoint, endpoint))
                .returning({ endpoint: pushSubscriptions.endpoint }),
            db
                .update(pushSubscriptions)
                .set({ appOpen, stateAt, ...(appOpen ? SESSION_RESET : {}) })
                .where(and(eq(pushSubscriptions.endpoint, endpoint), lte(pushSubscriptions.stateAt, stateAt))),
        ])
        return seen.length > 0
    }

    // Looks like a real report, at a real station of the city.
    async sendTest({ endpoint, keys, language }: PushSubscriptionInput): Promise<void> {
        const { transitNetworkDataService, capture, city } = this.dependencies
        const [stations, lines] = await Promise.all([
            transitNetworkDataService.getStations(),
            transitNetworkDataService.getLines(),
        ])
        // A ring line has no end station to name as the direction.
        const line = pick(lines.filter((candidate) => !candidate.isCircular && candidate.stations.length > 1))
        const stationIndex = Math.floor(Math.random() * (line.stations.length - 1))
        const message = testMessage(language, city, {
            stationId: line.stations[stationIndex],
            stationName: stations[line.stations[stationIndex]].name,
            lineName: line.name,
            directionName: stations[line.stations[line.stations.length - 1]].name,
            reportedAt: Date.now(),
        })

        const { failed, ...delivered } = await this.deliver([{ endpoint, ...keys, language }], () => message)
        const counts = { ...delivered, failed: failed.length }
        await capture({ kind: 'test', subscribers: 1, recipients: 1, held: 0, digests: 0, ...counts })
        if (counts.delivered === 0) {
            throw new AppError({
                message: 'Push service did not accept the message',
                statusCode: 502,
                internalCode: 'PUSH_DELIVERY_FAILED',
            })
        }
    }

    // Sends every due device one push for all reports it hasn't heard about.
    async deliverReports(reports: StoredReport[], now: number): Promise<void> {
        const { db, transitNetworkDataService, logger, capture, city } = this.dependencies
        // Older devices get nothing, and the app subscribes again whenever it opens.
        await pruneStalePushSubscriptions(db, now)
        const waiting = await this.waiting(reports, now)
        const due = waiting.filter(({ dueAt }) => dueAt <= now)
        if (due.length === 0) return

        const [stations, lines] = await Promise.all([
            transitNetworkDataService.getStations(),
            transitNetworkDataService.getLines(),
        ])
        const messageFor = ({ device, reports: news }: Waiting): PushMessage => {
            const report = news[news.length - 1]
            const line = lines.find(({ id }) => id === report.lineId)
            // A direction that names the reported station itself tells the rider nothing.
            const direction =
                report.directionId === null || report.directionId === report.stationId
                    ? undefined
                    : (stations[report.directionId] as Station | undefined)
            const latest = {
                stationId: report.stationId,
                stationName: stations[report.stationId].name,
                lineName: line?.name,
                directionName: direction?.name,
                reportedAt: Date.parse(report.timestamp),
            }
            const message =
                news.length > 1
                    ? digestMessage(device.language, city, news.length, latest)
                    : reportMessage(device.language, city, latest)
            return device.pushesThisSession + 1 >= MAX_PUSHES_PER_SESSION
                ? asLastOfSession(device.language, message)
                : message
        }

        const counts = { delivered: 0, gone: 0, failed: 0, delivery_duration_ms: 0 }
        for (let start = 0; start < due.length; start += SEND_BATCH_SIZE) {
            const batch = new Map(
                due.slice(start, start + SEND_BATCH_SIZE).map((item) => [item.device.endpoint, item] as const)
            )
            const { failed, ...sent } = await this.deliver(
                [...batch.values()].map(({ device }) => device),
                ({ endpoint }) => messageFor(batch.get(endpoint)!)
            )
            await this.recordAttempt(failed, now, false)
            await this.recordAttempt(
                [...batch.keys()].filter((endpoint) => !failed.includes(endpoint)),
                now,
                true
            )
            counts.delivered += sent.delivered
            counts.gone += sent.gone
            counts.failed += failed.length
            counts.delivery_duration_ms += sent.delivery_duration_ms
        }

        const [{ subscribers }] = await db.select({ subscribers: count() }).from(pushSubscriptions)
        const stats = {
            subscribers,
            recipients: due.length,
            held: waiting.filter(({ device, dueAt }) => dueAt > now && device.lastPushAt !== null).length,
            digests: due.filter(({ reports: news }) => news.length > 1).length,
            ...counts,
        }
        logger.info(stats, 'Sent report push notifications')
        await capture({ kind: 'report', ...stats })
    }

    async nextDelivery(reports: StoredReport[], now: number): Promise<number | null> {
        const waiting = await this.waiting(reports, now)
        return waiting.length === 0 ? null : Math.min(...waiting.map(({ dueAt }) => dueAt))
    }

    // Devices with reports they haven't heard about, and when each may get its next push.
    private async waiting(reports: StoredReport[], now: number): Promise<Waiting[]> {
        const { db, transitNetworkDataService } = this.dependencies
        if (reports.length === 0) return []
        const devices = await db
            .select()
            .from(pushSubscriptions)
            .where(
                and(
                    gte(pushSubscriptions.lastSeenAt, new Date(now - NOTIFY_AFTER_CLOSE_MS)),
                    lt(pushSubscriptions.pushesThisSession, MAX_PUSHES_PER_SESSION)
                )
            )
        if (devices.length === 0) return []
        // The transit data can change between the report and this lookup.
        const stations = await transitNetworkDataService.getStations()
        const known = reports.filter(({ stationId }) => stationId in stations)

        return devices.flatMap((device) => {
            const lastSeen = device.lastSeenAt.getTime()
            const news = known.filter(
                ({ timestamp, received }) =>
                    // Made while the app was open: the rider saw it there, or made it themselves.
                    Date.parse(timestamp) > lastSeen && received >= (device.coveredUntil?.getTime() ?? 0)
            )
            const dueAt = Math.max(
                device.appOpen ? lastSeen + OPEN_APP_SILENCE_MS : lastSeen,
                device.lastPushAt === null ? 0 : device.lastPushAt.getTime() + PUSH_GAPS_MS[device.pushesThisSession]
            )
            return news.length === 0 || dueAt > lastSeen + NOTIFY_AFTER_CLOSE_MS
                ? []
                : [{ device, reports: news, dueAt }]
        })
    }

    private async recordAttempt(endpoints: string[], now: number, delivered: boolean): Promise<void> {
        if (endpoints.length === 0) return
        const at = new Date(now)
        await this.dependencies.db
            .update(pushSubscriptions)
            .set({
                lastPushAt: at,
                ...(delivered && {
                    pushesThisSession: sql`${pushSubscriptions.pushesThisSession} + 1`,
                    coveredUntil: at,
                }),
            })
            // An app opened in the meantime has started a new session.
            .where(and(inArray(pushSubscriptions.endpoint, endpoints), lte(pushSubscriptions.lastSeenAt, at)))
    }

    private async deliver(
        subscriptions: Target[],
        messageFor: (subscription: Target) => PushMessage
    ): Promise<Record<Exclude<PushResult, 'failed'>, number> & { failed: string[]; delivery_duration_ms: number }> {
        const { db, logger, publicKey, authorize } = this.dependencies
        if (publicKey === undefined) {
            throw new AppError({
                message: 'Push notifications are not configured',
                statusCode: 503,
                internalCode: 'PUSH_UNAVAILABLE',
            })
        }

        const send = createPushSender(authorize)
        const counts: Record<PushResult, number> = { delivered: 0, gone: 0, failed: 0 }
        const gone: string[] = []
        const failed: string[] = []
        const queue = subscriptions.values()
        const sendFromQueue = async () => {
            for (const subscription of queue) {
                const { result, status } = await send(subscription, messageFor(subscription))
                counts[result]++
                if (result === 'gone') gone.push(subscription.endpoint)
                if (result === 'failed') {
                    failed.push(subscription.endpoint)
                    logger.warn({ pushService: new URL(subscription.endpoint).hostname, status }, 'Push message failed')
                }
            }
        }
        const startedAt = Date.now()
        await Promise.all(Array.from({ length: CONCURRENT_SENDS }, sendFromQueue))
        const delivery_duration_ms = Date.now() - startedAt

        for (let start = 0; start < gone.length; start += DELETE_BATCH_SIZE) {
            await db
                .delete(pushSubscriptions)
                .where(inArray(pushSubscriptions.endpoint, gone.slice(start, start + DELETE_BATCH_SIZE)))
        }
        return { delivered: counts.delivered, gone: counts.gone, failed, delivery_duration_ms }
    }
}
