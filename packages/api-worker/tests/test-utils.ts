import { env as workerEnv } from 'cloudflare:test'
import { vi } from 'vitest'

import type { Bindings } from '../src/app-env'
import { app } from '../src/index'
import { db, lineStations } from './test-db'
import { objectEnv } from './worker'
import type {
    IntakeRequest,
    NormalizedReport,
    PublicReportGate,
    TrustedReportGate,
} from '@freifahren/contracts/report-gate'

const overrides: Partial<Bindings> = {}

export const fakeReportGate = {
    minStationTrust: 1,
    intakeTrust: 1 as number | null,
    intakeFlags: null as string | null,
    unavailable: false,
    lastIntake: undefined as Record<string, unknown> | undefined,
}

export const resetFakeReportGate = () => {
    fakeReportGate.minStationTrust = 1
    fakeReportGate.intakeTrust = 1
    fakeReportGate.intakeFlags = null
    fakeReportGate.unavailable = false
    fakeReportGate.lastIntake = undefined
}

const hashFor = (request: { ip?: unknown; userAgent?: unknown }): string =>
    `fake:${String(request.ip ?? '')}:${String(request.userAgent ?? '')}`.slice(0, 32)

const reportGateBinding: PublicReportGate = {
    async viewer(body) {
        if (fakeReportGate.unavailable) throw new Error('Fake report gate unavailable')
        return {
            ok: true,
            data: {
                clientHash: hashFor(body.request),
                minStationTrust: fakeReportGate.minStationTrust,
            },
        }
    },
    async intake(body: IntakeRequest) {
        if (fakeReportGate.unavailable) throw new Error('Fake report gate unavailable')

        fakeReportGate.lastIntake = body as unknown as Record<string, unknown>
        return persistFakeReport(body)
    },
}

const persistFakeReport = async (
    body: Omit<IntakeRequest, 'report'> & { report: NormalizedReport },
    trust = fakeReportGate.intakeTrust,
    clientHash: string | null = hashFor(body.request)
) => {
    const cityDb = (workerEnv as unknown as Record<string, D1Database | undefined>)[body.city.dbBinding]
    if (cityDb === undefined) throw new Error('Unknown database binding')

    const now = Date.now()
    const row = await cityDb
        .prepare(
            `INSERT INTO reports
             (station_id, line_id, direction_id, timestamp, source, client_hash, trust, trust_flags)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             RETURNING report_id, station_id, line_id, direction_id, timestamp`
        )
        .bind(
            body.report.stationId,
            body.report.lineId,
            body.report.directionId,
            now,
            body.report.source,
            clientHash,
            trust,
            fakeReportGate.intakeFlags
        )
        .first<{
            report_id: number
            station_id: string
            line_id: string | null
            direction_id: string | null
            timestamp: number
        }>()

    if (row === null) throw new Error('Insert failed')
    return {
        ok: true,
        data: {
            reportId: row.report_id,
            stationId: row.station_id,
            lineId: row.line_id,
            directionId: row.direction_id,
            timestamp: new Date(row.timestamp).toISOString(),
        },
    } as const
}

export const trustedReportGateBinding: TrustedReportGate = {
    async intake(body) {
        if (fakeReportGate.unavailable) throw new Error('Fake report gate unavailable')
        fakeReportGate.lastIntake = body as unknown as Record<string, unknown>
        return persistFakeReport(
            {
                ...body,
                request: { ip: '', userAgent: '', asn: null, asOrganization: null, platform: 'telegram' },
            },
            1,
            null
        )
    },
}

export const setTestEnv = (values: Partial<Bindings>) => {
    Object.assign(overrides, values)
}

export const resetTestEnv = () => {
    for (const key of Object.keys(overrides)) delete overrides[key as keyof Bindings]
    resetFakeReportGate()
}

export const testEnv = (): Bindings => ({
    PUBLIC_EDGE_CACHE_DISABLED: overrides.PUBLIC_EDGE_CACHE_DISABLED,
    ADMIN_DATA_SNAPSHOT_AT: overrides.ADMIN_DATA_SNAPSHOT_AT,
    DB: workerEnv.DB,
    DB_HAMBURG: workerEnv.DB,
    DB_LEIPZIG: workerEnv.DB,
    DB_MUNICH: workerEnv.DB,
    DB_COLOGNE: workerEnv.DB,
    DB_NUREMBERG: workerEnv.DB,
    DB_HANNOVER: workerEnv.DB,
    DB_DUESSELDORF: workerEnv.DB,
    DB_DRESDEN: workerEnv.DB,
    DB_KARLSRUHE: workerEnv.DB,
    DB_FRANKFURT: workerEnv.DB,
    DB_STUTTGART: workerEnv.DB,
    DB_POTSDAM: workerEnv.DB,
    USERS_DB: workerEnv.USERS_DB,
    CORS_ORIGINS: overrides.CORS_ORIGINS ?? workerEnv.CORS_ORIGINS,
    PREVIEW_WORKERS_SUBDOMAIN: overrides.PREVIEW_WORKERS_SUBDOMAIN ?? workerEnv.PREVIEW_WORKERS_SUBDOMAIN,
    REPORT_GATE_MODE: overrides.REPORT_GATE_MODE,
    NODE_ENV: overrides.NODE_ENV ?? workerEnv.NODE_ENV,
    LOG_LEVEL: (overrides.LOG_LEVEL ?? workerEnv.LOG_LEVEL) as Bindings['LOG_LEVEL'],
    STRIPE_WEBHOOK_SECRET: overrides.STRIPE_WEBHOOK_SECRET ?? workerEnv.STRIPE_WEBHOOK_SECRET,
    POSTHOG_API_KEY: overrides.POSTHOG_API_KEY ?? workerEnv.POSTHOG_API_KEY,
    POSTHOG_HOST: overrides.POSTHOG_HOST ?? workerEnv.POSTHOG_HOST,
    PUSH_DELIVERY: overrides.PUSH_DELIVERY ?? workerEnv.PUSH_DELIVERY,
    PUSH_TOKENS: overrides.PUSH_TOKENS ?? workerEnv.PUSH_TOKENS,
    PUSH_SUBSCRIPTION_LIMIT: overrides.PUSH_SUBSCRIPTION_LIMIT,
    REPORT_GATE: overrides.REPORT_GATE ?? reportGateBinding,
    TRUSTED_REPORT_GATE: overrides.TRUSTED_REPORT_GATE ?? trustedReportGateBinding,
    ...overrides,
})

objectEnv.current = testEnv

export const setSystemTime = (date?: Date) => {
    if (date === undefined) {
        vi.useRealTimers()
        return
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(date)
}

export const appRequestWithRedirect = async (
    path: string,
    init?: RequestInit,
    targetApp = app,
    executionCtx?: ExecutionContext
) => {
    const response = await targetApp.request(path, init, testEnv(), executionCtx)
    if (response.status === 307) {
        const location = response.headers.get('Location')
        if (location) {
            const url = new URL(location, 'http://localhost')
            return targetApp.request(url.pathname + url.search, init, testEnv(), executionCtx)
        }
    }
    return response
}

export const sendReportRequest = async (payload: object, routeApp = app) =>
    appRequestWithRedirect(
        '/reports',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        },
        routeApp
    )

export const sendReportAt = async (timestamp: Date, stationId: string, lineId: string, routeApp = app) => {
    setSystemTime(timestamp)
    const response = await sendReportRequest({ stationId, lineId, source: 'web_app' }, routeApp)
    if (response.status !== 200) throw new Error(`report request failed with ${response.status}`)
}

// The line with the most stations in the seeded network, its stations in route order.
export const findLongestLine = async (): Promise<{ lineId: string; stationIds: string[] }> => {
    const rows = await db
        .select({ lineId: lineStations.lineId, stationId: lineStations.stationId, order: lineStations.order })
        .from(lineStations)
    const stopsByLine = new Map<string, { stationId: string; order: number }[]>()
    for (const row of rows) {
        stopsByLine.set(row.lineId, [...(stopsByLine.get(row.lineId) ?? []), row])
    }
    const longest = [...stopsByLine.entries()].sort((left, right) => right[1].length - left[1].length)[0]
    if (longest === undefined || longest[1].length < 8) throw new Error('expected a line with at least 8 stations')
    return {
        lineId: longest[0],
        stationIds: longest[1].sort((left, right) => left.order - right.order).map((stop) => stop.stationId),
    }
}

export const sendReportBurstAround = async ({
    center,
    stationId,
    lineId,
    count,
}: {
    center: Date
    stationId: string
    lineId: string
    count: number
}) => {
    for (let index = 0; index < count; index++) {
        await sendReportAt(new Date(center.getTime() + (index - (count - 1) / 2) * 60 * 1000), stationId, lineId)
    }
}
