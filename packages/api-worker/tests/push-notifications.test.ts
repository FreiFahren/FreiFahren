import {
    createExecutionContext,
    env,
    runDurableObjectAlarm,
    runInDurableObject,
    waitOnExecutionContext,
} from 'cloudflare:test'
import type { PushMessage, PushSubscriptionInput } from '@freifahren/contracts/push-notifications'
import { type AcceptedReportNotification, channelsFor } from '@freifahren/contracts/report-notifications'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { app } from '../src/index'
import type { PushDelivery } from '../src/modules/notifications/push-delivery'
import {
    MAX_PUSHES_PER_SESSION,
    PUSH_GAPS_MS,
    PushNotificationsService,
} from '../src/modules/notifications/push-notifications-service'
import { ReportNotificationsEntrypoint } from '../src/modules/notifications/report-notifications-entrypoint'
import { runNightlyJobs } from '../src/scheduled'
import {
    type Bytes,
    fromBase64Url,
    generateVapidKeys,
    toBase64Url,
    type VapidKeys,
} from '../src/modules/notifications/vapid'
import { TelegramReportsEntrypoint } from '../src/modules/reports/telegram-reports-entrypoint'
import { referenceCacheKey } from '../src/modules/transit/reference-cache'
import { TransitNetworkDataService } from '../src/modules/transit/transit-network-data-service'
import type { Lines, Stations } from '../src/modules/transit/types'
import { db, pushSubscriptions } from './test-db'
import { appRequestWithRedirect, resetTestEnv, sendReportRequest, setTestEnv, testEnv } from './test-utils'

type Device = {
    endpoint: string
    keys: PushSubscriptionInput['keys']
    decrypt: (body: Bytes) => Promise<PushMessage>
}

type Push = { endpoint: string; headers: Headers; body: Bytes; sentAt: number }

const text = new TextEncoder()
const P256 = { name: 'ECDH', namedCurve: 'P-256' }

const hkdf = async (salt: Bytes, input: ArrayBuffer | Bytes, info: Bytes, bytes: number) => {
    const key = await crypto.subtle.importKey('raw', input, 'HKDF', false, ['deriveBits'])
    return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8)
}

// The browser's side of RFC 8291.
const createDevice = async (endpoint: string): Promise<Device> => {
    const pair = (await crypto.subtle.generateKey(P256, true, ['deriveBits'])) as CryptoKeyPair
    const publicKey = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
    const auth = crypto.getRandomValues(new Uint8Array(16))

    return {
        endpoint,
        keys: { p256dh: toBase64Url(publicKey), auth: toBase64Url(auth) },
        decrypt: async (body) => {
            const salt = body.slice(0, 16)
            const senderPublic = body.slice(21, 21 + body[20])
            const senderKey = await crypto.subtle.importKey('raw', senderPublic, P256, false, [])
            const secret = await crypto.subtle.deriveBits(
                { name: 'ECDH', public: senderKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
                pair.privateKey,
                256
            )
            const info = new Uint8Array([...text.encode('WebPush: info\0'), ...publicKey, ...senderPublic])
            const input = await hkdf(auth, secret, info, 32)
            const contentKey = await hkdf(salt, input, text.encode('Content-Encoding: aes128gcm\0'), 16)
            const iv = await hkdf(salt, input, text.encode('Content-Encoding: nonce\0'), 12)
            const key = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['decrypt'])
            const plain = new Uint8Array(
                await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, body.slice(21 + body[20]))
            )
            let end = plain.length
            while (end > 0 && plain[end - 1] === 0) end--
            return JSON.parse(new TextDecoder().decode(plain.slice(0, end - 1))) as PushMessage
        },
    }
}

let vapidKeys: VapidKeys
let device: Device
let stations: Stations
let lines: Lines
let pushes: Push[] = []
let analytics: Record<string, unknown>[] = []
let pushServiceStatus = 201

const send = async (method: string, path: string, body: object) => {
    const ctx = createExecutionContext()
    const response = await appRequestWithRedirect(
        `/notifications${path}`,
        { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
        app,
        ctx
    )
    await waitOnExecutionContext(ctx)
    return response
}

const subscribe = async (settings: Partial<PushSubscriptionInput> & { appOpen?: boolean } = {}, to = device) => {
    const { appOpen = false, ...registration } = settings
    const response = await send('POST', '/subscription', {
        endpoint: to.endpoint,
        keys: to.keys,
        language: 'de',
        ...registration,
    })
    expect(response.status).toBe(200)
    const presence = await send('POST', '/presence', {
        endpoint: to.endpoint,
        appOpen,
        at: Date.now(),
    })
    expect(presence.status).toBe(200)
}

const MINUTE = 60_000
const delivery = () => env.PUSH_DELIVERY.getByName('berlin') as unknown as DurableObjectStub<PushDelivery>
const alarmTime = () => runInDurableObject(delivery(), (_, ctx) => ctx.storage.getAlarm())
const advance = (ms: number) => vi.setSystemTime(Date.now() + ms)

// Lets time pass and runs every alarm that falls due, as the runtime does.
const pass = async (ms: number) => {
    const end = Date.now() + ms
    for (;;) {
        const alarm = await alarmTime()
        if (alarm === null || alarm > end) break
        vi.setSystemTime(Math.max(Date.now(), alarm))
        await runDurableObjectAlarm(delivery())
    }
    vi.setSystemTime(end)
}

type ReportInput = Pick<AcceptedReportNotification['report'], 'stationId' | 'lineId' | 'directionId'>

let lastReportId = 0

const announce = async (
    report: ReportInput,
    source: AcceptedReportNotification['report']['source'] = 'web_app',
    timestamp = Date.now(),
    reportId = ++lastReportId
) => {
    const ctx = createExecutionContext()
    await new ReportNotificationsEntrypoint(ctx, testEnv()).reportAccepted({
        city: 'berlin',
        report: { ...report, reportId, timestamp: new Date(timestamp).toISOString(), source },
    })
    await waitOnExecutionContext(ctx)
}

// Announces a report and lets everything that is due at once go out.
const acceptReport = async (report: ReportInput, source?: AcceptedReportNotification['report']['source']) => {
    pushes = []
    advance(1)
    await announce(report, source)
    await pass(1)
}

beforeAll(async () => {
    vapidKeys = await generateVapidKeys()
    const transit = new TransitNetworkDataService(db)
    stations = await transit.getStations()
    lines = await transit.getLines()
})

beforeEach(async () => {
    // Far ahead, so the runtime never fires an alarm by itself in between.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2030-09-06T12:00:00Z'))
    pushes = []
    analytics = []
    pushServiceStatus = 201
    device = await createDevice('https://fcm.googleapis.com/fcm/send/device')
    setTestEnv({ VAPID_PUBLIC_KEY: vapidKeys.publicKey, VAPID_PRIVATE_KEY: vapidKeys.privateKey })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const request = new Request(input as RequestInfo, init as RequestInit)
        if (request.url.startsWith('https://posthog.test/')) {
            analytics.push(await request.json())
            return new Response(null, { status: 200 })
        }
        pushes.push({
            endpoint: request.url,
            headers: request.headers,
            body: new Uint8Array(await request.arrayBuffer()),
            sentAt: Date.now(),
        })
        return new Response(null, { status: pushServiceStatus })
    })
})

afterEach(async () => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    resetTestEnv()
    await db.delete(pushSubscriptions)
    await runInDurableObject(delivery(), async (_, ctx) => {
        ctx.storage.sql.exec('DELETE FROM reports')
        await ctx.storage.deleteAlarm()
    })
})

// Requests with an execution context fill the transit cache, which every suite shares.
afterAll(async () => {
    const cache = (caches as unknown as { default: Cache }).default
    await Promise.all(['stations', 'lines'].map((key) => cache.delete(referenceCacheKey('berlin', key))))
})

// A line, one of its stations, and its last stop.
// The city's clock, as the messages show it.
const berlinTime = (at: number) =>
    new Date(at).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })

const lineWithStation = () => {
    const line = lines.find((candidate) => candidate.stations.length > 2)!
    return { line, stationId: line.stations[0], directionId: line.stations.at(-1)! }
}

describe('push subscriptions', () => {
    it('hands out the public key, or null when push is not configured', async () => {
        const configured = await appRequestWithRedirect('/notifications/public-key')
        expect(await configured.json()).toEqual({ publicKey: vapidKeys.publicKey })

        setTestEnv({ VAPID_PUBLIC_KEY: '' })
        const unconfigured = await appRequestWithRedirect('/notifications/public-key')
        expect(await unconfigured.json()).toEqual({ publicKey: null })
    })

    it.each([
        'https://example.com/push',
        'http://fcm.googleapis.com/push',
        'https://fcm.googleapis.com.example.com/push',
        'https://fcm.googleapis.com:8443/push',
    ])('refuses %s, which is not a push service', async (endpoint) => {
        const response = await send('POST', '/subscription', {
            endpoint,
            keys: device.keys,
            language: 'de',
        })
        expect(response.status).toBe(400)
    })

    it('deletes a subscription, including when none was stored', async () => {
        const { line, stationId } = lineWithStation()
        await subscribe()
        expect((await send('DELETE', '/subscription', { endpoint: device.endpoint })).status).toBe(200)
        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect(pushes).toHaveLength(0)

        expect((await send('DELETE', '/subscription', { endpoint: device.endpoint })).status).toBe(200)
        expect(await (await send('DELETE', '/subscription', { endpoint: device.endpoint })).json()).toEqual({
            ok: true,
        })
    })

    it('limits new subscriptions per address', async () => {
        const seen: string[] = []
        setTestEnv({
            PUSH_SUBSCRIPTION_LIMIT: { limit: async ({ key }) => ({ success: seen.push(key) <= 1 }) },
        })
        const subscribeFrom = (ip: string) =>
            appRequestWithRedirect('/notifications/subscription', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
                body: JSON.stringify({ endpoint: device.endpoint, keys: device.keys, language: 'de' }),
            })
        expect((await subscribeFrom('192.0.2.1')).status).toBe(200)
        expect((await subscribeFrom('192.0.2.1')).status).toBe(429)
        expect(seen).toEqual(['192.0.2.1', '192.0.2.1'])
    })

    it('refuses a delete whose body is not a push endpoint', async () => {
        expect((await send('DELETE', '/subscription', { endpoint: 'https://example.com/push' })).status).toBe(400)
        expect((await send('DELETE', '/subscription', {})).status).toBe(400)
    })

    it('allows DELETE on a notifications preflight', async () => {
        const preflight = await appRequestWithRedirect('/notifications/subscription', {
            method: 'OPTIONS',
            headers: { Origin: 'http://localhost:1871', 'Access-Control-Request-Method': 'DELETE' },
        })
        expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:1871')
        expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('DELETE')
    })
})

describe('push presence', () => {
    it('asks an unknown endpoint to register', async () => {
        const response = await send('POST', '/presence', {
            endpoint: device.endpoint,
            appOpen: false,
            at: Date.now(),
        })
        expect(response.status).toBe(404)
    })

    it('updates whether the app is open', async () => {
        const { line, stationId } = lineWithStation()
        const report = { stationId, lineId: line.id, directionId: null }
        await subscribe({ appOpen: true })
        await acceptReport(report)
        expect(pushes).toHaveLength(0)

        expect(
            (await send('POST', '/presence', { endpoint: device.endpoint, appOpen: false, at: Date.now() })).status
        ).toBe(200)
        await acceptReport(report)
        expect(pushes).toHaveLength(1)
    })

    it('ignores a presence update older than the stored one', async () => {
        const { line, stationId } = lineWithStation()
        const report = { stationId, lineId: line.id, directionId: null }
        await subscribe({ appOpen: true })
        const closedAt = Date.now()
        expect(
            (await send('POST', '/presence', { endpoint: device.endpoint, appOpen: false, at: closedAt })).status
        ).toBe(200)
        expect(
            (await send('POST', '/presence', { endpoint: device.endpoint, appOpen: true, at: closedAt - 1_000 })).status
        ).toBe(200)

        await acceptReport(report)
        expect(pushes).toHaveLength(1)
    })

    it('refreshes last seen even when the presence state is stale', async () => {
        await subscribe({ appOpen: true })
        const storedAt = Date.now()
        vi.setSystemTime(storedAt + MINUTE)
        expect(
            (
                await send('POST', '/presence', {
                    endpoint: device.endpoint,
                    appOpen: true,
                    at: storedAt - 3 * MINUTE,
                })
            ).status
        ).toBe(200)

        const [row] = await db.select().from(pushSubscriptions)
        expect(row.lastSeenAt.getTime()).toBe(Date.now())
    })

    it('does not change whether the app is open when the presence state is stale', async () => {
        await subscribe({ appOpen: true })
        const closedAt = Date.now()
        expect(
            (await send('POST', '/presence', { endpoint: device.endpoint, appOpen: false, at: closedAt })).status
        ).toBe(200)
        expect(
            (await send('POST', '/presence', { endpoint: device.endpoint, appOpen: true, at: closedAt - 1_000 })).status
        ).toBe(200)

        const [row] = await db.select().from(pushSubscriptions)
        expect(row.appOpen).toBe(false)
    })

    it('clamps a future client time so a later update still lands', async () => {
        const { line, stationId } = lineWithStation()
        const report = { stationId, lineId: line.id, directionId: null }
        await subscribe({ appOpen: false })
        expect(
            (
                await send('POST', '/presence', {
                    endpoint: device.endpoint,
                    appOpen: true,
                    at: Date.now() + 60 * 60_000,
                })
            ).status
        ).toBe(200)
        expect(
            (await send('POST', '/presence', { endpoint: device.endpoint, appOpen: false, at: Date.now() })).status
        ).toBe(200)

        await acceptReport(report)
        expect(pushes).toHaveLength(1)
    })
})

describe('accepted report notifications', () => {
    it('fits the encrypted report inside the Mozilla mobile bridge envelope', async () => {
        const firefox = await createDevice('https://updates.push.services.mozilla.com/wpush/v2/device')
        const { line, stationId, directionId } = lineWithStation()
        await subscribe({}, firefox)
        await acceptReport({ stationId, lineId: line.id, directionId })

        expect(pushes).toHaveLength(1)
        const { body, headers } = pushes[0]
        // Autopush checks the serialized FCM data after base64url encoding the encrypted body.
        const data = { chid: crypto.randomUUID(), body: toBase64Url(body), con: headers.get('Content-Encoding') }
        expect(text.encode(JSON.stringify(data)).byteLength).toBeLessThanOrEqual(4096)
        expect(body.byteLength).toBeGreaterThanOrEqual(2048)
        expect(await firefox.decrypt(body)).toMatchObject({
            title: `${stations[stationId].name}, ${line.name} ${stations[directionId].name}`,
            path: `/reports/${stationId}`,
            count: 1,
        })
    })

    it('sends an encrypted, signed message in the language of the device', async () => {
        const { line, stationId, directionId } = lineWithStation()
        await subscribe()
        await acceptReport({ stationId, lineId: line.id, directionId })

        expect(pushes).toHaveLength(1)
        expect(pushes[0].endpoint).toBe(device.endpoint)
        expect(pushes[0].body.byteLength).toBe(4096)
        expect(pushes[0].headers.get('TTL')).toBe(String(15 * 60))
        expect(pushes[0].headers.get('Urgency')).toBe('high')
        expect(pushes[0].headers.get('Content-Encoding')).toBe('aes128gcm')
        expect(await device.decrypt(pushes[0].body)).toEqual({
            title: `${stations[stationId].name}, ${line.name} ${stations[directionId].name}`,
            body: 'Um 14:00 Uhr gemeldet',
            tag: `report-${stationId}`,
            path: `/reports/${stationId}`,
            timestamp: Date.parse('2030-09-06T12:00:00.001Z'),
            count: 1,
        })

        const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(pushes[0].headers.get('Authorization') ?? '')!
        expect(key).toBe(vapidKeys.publicKey)
        const [header, claims, signature] = token.split('.')
        const verifyKey = await crypto.subtle.importKey(
            'raw',
            fromBase64Url(key),
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['verify']
        )
        const valid = await crypto.subtle.verify(
            { name: 'ECDSA', hash: 'SHA-256' },
            verifyKey,
            fromBase64Url(signature),
            text.encode(`${header}.${claims}`)
        )
        expect(valid).toBe(true)
        expect(JSON.parse(new TextDecoder().decode(fromBase64Url(claims)))).toMatchObject({
            aud: 'https://fcm.googleapis.com',
        })
    })

    it('leaves out a direction that names the reported station itself', async () => {
        const { line, stationId } = lineWithStation()
        await subscribe()
        await acceptReport({ stationId, lineId: line.id, directionId: stationId })

        expect((await device.decrypt(pushes[0].body)).title).toBe(`${stations[stationId].name}, ${line.name}`)
    })

    it('fills in what is missing in English too', async () => {
        const { line, stationId } = lineWithStation()
        await subscribe({ language: 'en' })

        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect((await device.decrypt(pushes[0].body)).title).toBe(`${stations[stationId].name}, ${line.name}`)

        await pass(5 * MINUTE)
        await acceptReport({ stationId, lineId: null, directionId: null })
        expect(await device.decrypt(pushes[0].body)).toMatchObject({
            title: stations[stationId].name,
            body: 'Reported at 14:05',
        })
    })

    it('skips a report from a station the transit data no longer knows', async () => {
        await subscribe()
        await acceptReport({ stationId: 'removed-station', lineId: null, directionId: null })

        expect(pushes).toHaveLength(0)
    })

    it('reaches a device for 30 minutes after the app was closed', async () => {
        const { line, stationId } = lineWithStation()
        const report = { stationId, lineId: line.id, directionId: null }
        await subscribe()

        await pass(29 * MINUTE)
        await acceptReport(report)
        expect(pushes).toHaveLength(1)

        await pass(2 * MINUTE)
        await acceptReport(report)
        expect(pushes).toHaveLength(0)
    })

    it('stays quiet while the app is open, unless it stopped reporting in', async () => {
        const { line, stationId } = lineWithStation()
        const report = { stationId, lineId: line.id, directionId: null }
        await subscribe({ appOpen: true })

        await acceptReport(report)
        expect(pushes).toHaveLength(0)

        await pass(MINUTE)
        await acceptReport(report)
        expect(pushes).toHaveLength(0)

        // Closed without a word, as when the app is swiped away on iOS.
        await pass(2 * MINUTE)
        expect(pushes).toHaveLength(1)
        expect(await device.decrypt(pushes[0].body)).toMatchObject({ count: 2 })
    })

    it('counts each send for PostHog without identifying any device', async () => {
        const { line, stationId } = lineWithStation()
        setTestEnv({ POSTHOG_API_KEY: 'key', POSTHOG_HOST: 'https://posthog.test' })
        await subscribe()
        await subscribe({ appOpen: true }, { ...device, endpoint: 'https://web.push.apple.com/open' })

        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect(analytics).toHaveLength(1)
        expect(analytics[0]).toMatchObject({
            event: 'push_notifications_sent',
            distinct_id: 'api-worker',
            properties: {
                city: 'berlin',
                kind: 'report',
                subscribers: 2,
                recipients: 1,
                delivered: 1,
                held: 0,
                digests: 0,
                delivery_duration_ms: expect.any(Number),
            },
        })
        expect(JSON.stringify(analytics)).not.toContain('push.apple.com')
        expect(JSON.stringify(analytics)).not.toContain(device.endpoint)
    })

    it('does not wait for a PostHog that never answers', async () => {
        const { line, stationId } = lineWithStation()
        setTestEnv({ POSTHOG_API_KEY: 'key', POSTHOG_HOST: 'https://posthog.test' })
        await subscribe()
        const answer = vi.mocked(globalThis.fetch).getMockImplementation()!
        vi.mocked(globalThis.fetch).mockImplementation((input, init) =>
            String(input).startsWith('https://posthog.test/')
                ? new Promise((_, reject) => {
                      init!.signal!.addEventListener('abort', () => reject(new Error('Timed out')))
                  })
                : answer(input, init)
        )
        vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
            const controller = new AbortController()
            setTimeout(() => controller.abort(), 20)
            return controller.signal
        })

        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect(pushes).toHaveLength(1)
    })

    it('drops a device it has not seen for 30 minutes', async () => {
        const { line, stationId } = lineWithStation()
        await subscribe()

        await pass(31 * MINUTE)
        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect(pushes).toHaveLength(0)
        expect(await db.select().from(pushSubscriptions)).toHaveLength(0)
    })

    it('prunes subscriptions not seen for 30 minutes during the nightly cleanup', async () => {
        await subscribe()
        const recent = await createDevice('https://web.push.apple.com/recent')
        await subscribe({}, recent)

        await pass(31 * MINUTE)
        await send('POST', '/presence', { endpoint: recent.endpoint, appOpen: false, at: Date.now() })
        await runNightlyJobs(testEnv())

        const remaining = await db.select().from(pushSubscriptions)
        expect(remaining.map((row) => row.endpoint)).toEqual([recent.endpoint])
    })

    it('still surfaces a prune failure from the nightly cleanup', async () => {
        await subscribe()
        await pass(31 * MINUTE)
        const unavailable = new Proxy(testEnv().DB!, {
            get: () => () => {
                throw new Error('database unavailable')
            },
        })
        const failing = Object.fromEntries(
            Object.entries(testEnv()).map(([key, value]) => [
                key,
                key === 'DB' || key.startsWith('DB_') ? unavailable : value,
            ])
        )
        await expect(runNightlyJobs(failing as ReturnType<typeof testEnv>)).rejects.toThrow()
        expect(await db.select().from(pushSubscriptions)).toHaveLength(1)
    })

    it('forgets a subscription the browser dropped, but keeps one that failed for now', async () => {
        const { line, stationId } = lineWithStation()
        const report = { stationId, lineId: line.id, directionId: null }
        await subscribe()

        pushServiceStatus = 500
        await acceptReport(report)
        expect(await db.select().from(pushSubscriptions)).toHaveLength(1)
        pushServiceStatus = 410
        await pass(5 * MINUTE)
        expect(pushes).toHaveLength(2)
        await pass(5 * MINUTE)
        await acceptReport(report)
        expect(pushes).toHaveLength(0)
    })

    it('reaches every subscriber when there are more than it sends to at once', async () => {
        const { line, stationId } = lineWithStation()
        const endpoints = Array.from({ length: 15 }, (_, index) => `https://web.push.apple.com/device-${index}`)
        for (const endpoint of endpoints) await subscribe({}, { ...device, endpoint })
        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect(pushes.map((push) => push.endpoint).sort()).toEqual([...endpoints].sort())
    })

    it('also announces reports from Telegram', async () => {
        const { line, stationId } = lineWithStation()
        await subscribe()
        advance(1)
        const ctx = createExecutionContext()
        const result = await new TelegramReportsEntrypoint(ctx, testEnv()).intake({
            city: 'berlin',
            report: { stationId, lineId: line.id, directionId: null },
        })
        await waitOnExecutionContext(ctx)
        expect(result.ok).toBe(true)
        await pass(1)
        expect(pushes).toHaveLength(1)
    })

    it('leaves web reports to the gate, which announces them once they are trusted', async () => {
        const { line, stationId } = lineWithStation()
        await subscribe()
        const report = { stationId, lineId: line.id, source: 'web_app' }

        expect((await sendReportRequest(report)).status).toBe(200)
        expect(pushes).toHaveLength(0)

        advance(1)
        setTestEnv({ REPORT_GATE_MODE: 'preview-open' })
        expect((await sendReportRequest(report)).status).toBe(200)
        await vi.waitFor(async () => expect(await alarmTime()).toBe(Date.now() + 1))
        await pass(1)
        expect(pushes).toHaveLength(1)
    })
})

describe('report notification channels', () => {
    const sources = ['web_app', 'mini_app', 'mobile_app', 'telegram'] as const

    it.each(sources)('sends push for %s reports and telegram only when the report is not from telegram', (source) => {
        expect(
            channelsFor({
                reportId: 1,
                stationId: 'a',
                lineId: null,
                directionId: null,
                timestamp: new Date().toISOString(),
                source,
            })
        ).toEqual({
            telegram: source !== 'telegram',
            push: true,
        })
    })

    it.each(sources)('announces %s reports to push, and to telegram unless they came from telegram', async (source) => {
        const { line, stationId } = lineWithStation()
        const telegram: AcceptedReportNotification[] = []
        setTestEnv({
            TELEGRAM_NOTIFICATIONS: {
                reportAccepted: async (input) => {
                    telegram.push(input)
                },
            },
        })
        await subscribe()
        await acceptReport({ stationId, lineId: line.id, directionId: null }, source)
        expect(pushes).toHaveLength(1)
        expect(telegram).toHaveLength(source === 'telegram' ? 0 : 1)
        if (source !== 'telegram') expect(telegram[0]?.report.source).toBe(source)
    })

    it('still sends push when telegram fails', async () => {
        const { line, stationId } = lineWithStation()
        setTestEnv({
            TELEGRAM_NOTIFICATIONS: {
                reportAccepted: async () => {
                    throw new Error('Telegram unavailable')
                },
            },
        })
        await subscribe()
        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect(pushes).toHaveLength(1)
    })

    it('still calls telegram when push fails', async () => {
        const { line, stationId } = lineWithStation()
        const telegram: AcceptedReportNotification[] = []
        setTestEnv({
            TELEGRAM_NOTIFICATIONS: {
                reportAccepted: async (input) => {
                    telegram.push(input)
                },
            },
        })
        setTestEnv({
            PUSH_DELIVERY: {
                getByName: () => ({
                    accept: async () => {
                        throw new Error('Push unavailable')
                    },
                }),
            },
        })
        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect(telegram).toHaveLength(1)
    })

    it('skips telegram when the binding is missing', async () => {
        const { line, stationId } = lineWithStation()
        await subscribe()
        await acceptReport({ stationId, lineId: line.id, directionId: null })
        expect(pushes).toHaveLength(1)
    })
})

describe('push delivery', () => {
    const lastAlert = 'Letzte Benachrichtigung, bis du die App öffnest.'
    const singleReport = () => {
        const { line, stationId } = lineWithStation()
        return {
            report: { stationId, lineId: line.id, directionId: null },
            title: `${stations[stationId].name}, ${line.name}`,
        }
    }

    it('stores a report before sending anything, and sends one announced twice only once', async () => {
        const { report } = singleReport()
        await subscribe()
        advance(1)
        await announce(report, 'web_app', Date.now(), 900_001)
        expect(pushes).toHaveLength(0)
        expect(await alarmTime()).toBe(Date.now() + 1)
        await announce(report, 'web_app', Date.now(), 900_001)
        await pass(1)
        expect(pushes).toHaveLength(1)
        await pass(10 * MINUTE)
        expect(pushes).toHaveLength(1)
    })

    it('pushes the first report at once and bundles the next ones after 5 minutes', async () => {
        const { report, title } = singleReport()
        await subscribe()
        await acceptReport(report)
        expect(await device.decrypt(pushes[0].body)).toMatchObject({ title, count: 1 })

        await pass(MINUTE)
        await acceptReport(report)
        await acceptReport(report)
        const latest = Date.now() - 1
        expect(pushes).toHaveLength(0)

        await pass(4 * MINUTE)
        expect(pushes).toHaveLength(1)
        expect(await device.decrypt(pushes[0].body)).toEqual({
            title: '2 neue Meldungen in Berlin',
            body: `Zuletzt um ${berlinTime(latest)} Uhr: ${title}`,
            tag: 'reports-digest',
            path: '/reports',
            timestamp: latest,
            count: 2,
        })
    })

    it('names the station when only one report waited', async () => {
        const { report, title } = singleReport()
        await subscribe()
        await acceptReport(report)
        await acceptReport(report)
        const reportedAt = Date.now() - 1
        expect(pushes).toHaveLength(0)
        await pass(5 * MINUTE)
        // It waited five minutes, so it shows when it was made rather than when it was sent.
        expect(pushes[0].sentAt).toBeGreaterThan(reportedAt + 4 * MINUTE)
        expect(await device.decrypt(pushes[0].body)).toMatchObject({
            title,
            body: `Um ${berlinTime(reportedAt)} Uhr gemeldet`,
            timestamp: reportedAt,
            count: 1,
        })
    })

    it('spreads the pushes of a busy half hour over it and says which one is the last', async () => {
        const { report } = singleReport()
        await subscribe()
        const closedAt = Date.now()
        // Berlin on a busy day: 18 reports in 30 minutes.
        for (let index = 0; index < 18; index++) {
            await pass(MINUTE)
            await announce(report)
            await pass((2 * MINUTE) / 3)
        }
        await pass(10 * MINUTE)

        const messages = await Promise.all(pushes.map(({ body }) => device.decrypt(body)))
        expect(pushes.map(({ sentAt }) => Math.round((sentAt - closedAt) / MINUTE))).toEqual([1, 6, 16, 26])
        expect(messages.map(({ count }) => count).reduce((sum = 0, count = 0) => sum + count, 0)).toBe(16)
        expect(messages.map(({ body }) => body.endsWith(lastAlert))).toEqual([false, false, false, true])
        // Stored reports are gone after half an hour, and nothing wakes up any more.
        await pass(30 * MINUTE)
        expect(await alarmTime()).toBeNull()
    })

    it('says so when the last push covers a single report', async () => {
        const { report, title } = singleReport()
        await subscribe()
        for (let push = 0; push < MAX_PUSHES_PER_SESSION; push++) {
            await acceptReport(report)
            expect(pushes).toHaveLength(1)
            if (push + 1 < MAX_PUSHES_PER_SESSION) await pass(PUSH_GAPS_MS[push + 1])
        }
        expect(await device.decrypt(pushes[0].body)).toMatchObject({
            title,
            body: `Um ${berlinTime(Date.now() - 1)} Uhr gemeldet. ${lastAlert}`,
            count: 1,
        })
    })

    it('bundles for more devices than D1 binds in one query', async () => {
        const { report } = singleReport()
        const endpoints = Array.from({ length: 120 }, (_, index) => `https://web.push.apple.com/device-${index}`)
        for (const endpoint of endpoints) await subscribe({}, { ...device, endpoint })

        await acceptReport(report)
        expect(pushes.map(({ endpoint }) => endpoint).sort()).toEqual([...endpoints].sort())
        await acceptReport(report)
        expect(pushes).toHaveLength(0)
        await pass(5 * MINUTE)
        expect(pushes).toHaveLength(120)
        await pass(10 * MINUTE)
        expect(pushes).toHaveLength(120)
    })

    it('retries a failed push after the gap without using one up', async () => {
        const { report, title } = singleReport()
        await subscribe()
        pushServiceStatus = 500
        await acceptReport(report)
        expect(pushes).toHaveLength(1)
        const [stored] = await db.select().from(pushSubscriptions)
        expect(stored).toMatchObject({ pushesThisSession: 0, coveredUntil: null })

        pushServiceStatus = 201
        await pass(4 * MINUTE)
        expect(pushes).toHaveLength(1)
        await pass(MINUTE)
        expect(pushes).toHaveLength(2)
        expect(await device.decrypt(pushes[1].body)).toMatchObject({ title, count: 1 })
        await pass(10 * MINUTE)
        expect(pushes).toHaveLength(2)
    })

    it('sends after a crash what was stored before it', async () => {
        const { report } = singleReport()
        await subscribe()
        const send = vi
            .spyOn(PushNotificationsService.prototype, 'deliverReports')
            .mockRejectedValueOnce(new Error('Crash'))
        advance(1)
        await announce(report)
        advance(1)
        await expect(runDurableObjectAlarm(delivery())).rejects.toThrow('Crash')
        expect(pushes).toHaveLength(0)

        // The runtime runs a failed alarm again; here the next report does.
        send.mockRestore()
        await acceptReport(report)
        expect(await device.decrypt(pushes[0].body)).toMatchObject({ count: 2 })
    })

    it('leaves out reports made before the app was closed, such as the rider’s own', async () => {
        const { report } = singleReport()
        const madeAt = Date.now()
        advance(2_000)
        await subscribe()
        advance(3_000)
        // Scoring finished after the rider closed the app.
        await announce(report, 'web_app', madeAt)
        await pass(MINUTE)
        expect(pushes).toHaveLength(0)
    })

    it('starts over when the app is opened again', async () => {
        const { report, title } = singleReport()
        await subscribe()
        await acceptReport(report)
        await acceptReport(report)
        expect(pushes).toHaveLength(0)

        await send('POST', '/presence', { endpoint: device.endpoint, appOpen: true, at: Date.now() })
        advance(1)
        await send('POST', '/presence', { endpoint: device.endpoint, appOpen: false, at: Date.now() })
        await acceptReport(report)
        expect(pushes).toHaveLength(1)
        expect(await device.decrypt(pushes[0].body)).toMatchObject({ title, count: 1 })
    })

    it('sends nothing that comes due after the 30 minutes', async () => {
        const { report } = singleReport()
        await subscribe()
        await pass(27 * MINUTE)
        await acceptReport(report)
        expect(pushes).toHaveLength(1)
        await acceptReport(report)
        await pass(10 * MINUTE)
        expect(pushes).toHaveLength(0)
    })

    it('stops when the keys are removed', async () => {
        const { report } = singleReport()
        await subscribe()
        await acceptReport(report)
        await acceptReport(report)
        setTestEnv({ VAPID_PRIVATE_KEY: '' })
        await pass(10 * MINUTE)
        expect(pushes).toHaveLength(0)
        expect(await alarmTime()).toBeNull()
    })
})

describe('push service tokens', () => {
    const sentTokens = () => new Set(pushes.map(({ headers }) => headers.get('Authorization')))

    it('reuses one token per push service, across deliveries and cities, for six hours', async () => {
        const { line, stationId } = lineWithStation()
        const report = { stationId, lineId: line.id, directionId: null }
        const endpoints = ['https://web.push.apple.com/a', 'https://web.push.apple.com/b', device.endpoint]
        for (const endpoint of endpoints) await subscribe({}, { ...device, endpoint })
        await acceptReport(report)
        expect(pushes).toHaveLength(3)
        const first = sentTokens()
        expect(first.size).toBe(2)

        await acceptReport(report)
        await pass(5 * MINUTE)
        expect(pushes).toHaveLength(3)
        expect(sentTokens()).toEqual(first)

        const tokens = env.PUSH_TOKENS.getByName('all')
        const apple = 'https://web.push.apple.com'
        const [one, other] = await Promise.all([tokens.authorization(apple), tokens.authorization(apple)])
        expect(first).toContain(one)
        expect(other).toBe(one)
        advance(6 * 60 * MINUTE)
        expect(await tokens.authorization(apple)).not.toBe(one)
    })

    it('signs a new token when the keys change', async () => {
        const tokens = env.PUSH_TOKENS.getByName('all')
        const before = await tokens.authorization('https://web.push.apple.com')
        const other = await generateVapidKeys()
        setTestEnv({ VAPID_PUBLIC_KEY: other.publicKey, VAPID_PRIVATE_KEY: other.privateKey })
        const after = await tokens.authorization('https://web.push.apple.com')
        expect(after).not.toBe(before)
        expect(after.endsWith(`k=${other.publicKey}`)).toBe(true)
    })
})

describe('test notification', () => {
    const testRequest = () => ({ endpoint: device.endpoint, keys: device.keys, language: 'de' })

    it('arrives after three seconds', async () => {
        vi.useRealTimers()
        setTestEnv({ POSTHOG_API_KEY: 'key', POSTHOG_HOST: 'https://posthog.test' })
        const start = Date.now()
        const response = await send('POST', '/test', testRequest())
        expect(response.status).toBe(200)
        expect(Date.now() - start).toBeGreaterThanOrEqual(2_900)
        expect(analytics).toHaveLength(1)
        expect(analytics[0]).toMatchObject({
            event: 'push_notifications_sent',
            properties: { kind: 'test', delivery_duration_ms: expect.any(Number) },
        })

        const message = await device.decrypt(pushes[0].body)
        const stationId = /^\/reports\/(.+)$/.exec(message.path)![1]
        expect(message.title.startsWith(`Test: ${stations[stationId].name}, `)).toBe(true)
        expect(message.tag).toBe('test')
    })

    it('reports a refused message', async () => {
        pushServiceStatus = 403
        expect((await send('POST', '/test', testRequest())).status).toBe(502)
    })

    it('refuses in production', async () => {
        setTestEnv({ NODE_ENV: 'production' })
        expect((await send('POST', '/test', testRequest())).status).toBe(404)
        expect(pushes).toHaveLength(0)
    })

    it('still sends in a preview', async () => {
        setTestEnv({ NODE_ENV: 'production', REPORT_GATE_MODE: 'preview-open' })
        expect((await send('POST', '/test', testRequest())).status).toBe(200)
        expect(pushes).toHaveLength(1)
    })
})
