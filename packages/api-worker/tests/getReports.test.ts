import { env } from 'cloudflare:test'
import { eq } from 'drizzle-orm'
import { DateTime, Settings } from 'luxon'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from '../src/index'
import {
    DEFAULT_REPORTS_TIMEFRAME,
    getDefaultReportsRange,
    MAX_REPORTS_AGE_MS,
    MAX_REPORTS_TIMEFRAME,
} from '../src/modules/reports/constants'
import { clearPredictionSamples } from '../src/modules/reports/prediction-sample-cache'
import { ReportsService } from '../src/modules/reports/reports-service'
import { TransitNetworkDataService } from '../src/modules/transit/transit-network-data-service'
import { db, lineStations, lines, reports } from './test-db'
import { appRequestWithRedirect, findLongestLine, sendReportRequest, setSystemTime } from './test-utils'

let testStationId: string
let testLineId: string

const sendReportAt = async (timestamp: Date, stationId: string = testStationId, lineId: string = testLineId) => {
    setSystemTime(timestamp)
    expect((await sendReportRequest({ stationId, lineId, source: 'web_app' })).status).toBe(200)
}

const toIsoSeconds = (value: DateTime) => value.toUTC().toISO({ suppressMilliseconds: true })!

const getRealReports = async (response: Response) => {
    const body = (await response.json()) as Array<{
        timestamp: string
        stationId: string
        isPredicted: boolean
        expiresAt: string | null
    }>

    return body.filter((report) => !report.isPredicted)
}

const getValidReportPayload = async () => {
    const [stationOnLine] = await db
        .select({ stationId: lineStations.stationId })
        .from(lineStations)
        .where(eq(lineStations.lineId, testLineId))
        .limit(1)

    return {
        stationId: stationOnLine.stationId,
        lineId: testLineId,
        directionId: stationOnLine.stationId,
        source: 'web_app' as const,
    }
}

describe('Timeframe filtering', () => {
    beforeAll(async () => {
        const [line] = await db.select({ id: lines.id }).from(lines).limit(1)
        testLineId = line.id

        const [stationOnLine] = await db
            .select({ stationId: lineStations.stationId })
            .from(lineStations)
            .where(eq(lineStations.lineId, testLineId))
            .limit(1)
        testStationId = stationOnLine.stationId
    })

    beforeEach(async () => {
        await db.delete(reports)
    })

    afterEach(async () => {
        await db.delete(reports)
        Settings.now = () => Date.now()
        setSystemTime()
    })

    it('refreshes the shared prediction sample after one minute without delaying live reports', async ({
        onTestFinished,
    }) => {
        onTestFinished(clearPredictionSamples)
        const start = DateTime.utc(2026, 12, 25, 10)
        const transit = new TransitNetworkDataService(db)
        const service = () => new ReportsService(db, transit, undefined, 'berlin')
        const range = { from: start.minus({ hours: 1 }), to: start.plus({ minutes: 1 }) }
        const predict = (seconds: number, minStationTrust = 0) => {
            const currentTime = start.plus({ seconds })
            setSystemTime(currentTime.toJSDate())
            return service().getLiveMapPredictions({
                ...range,
                currentTime,
                liveReports: [],
                viewer: { minStationTrust },
            })
        }

        expect(await predict(0)).toEqual([])
        await sendReportAt(start.plus({ seconds: 1 }).toJSDate())
        expect(await predict(59)).toEqual([])
        const live = await service().getLiveReports({ ...range, currentTime: start.plus({ seconds: 59 }) })
        expect(live.map((row) => row.stationId)).toEqual([testStationId])
        expect((await predict(60)).map((row) => row.stationId)).toEqual([testStationId])
        expect(await predict(61, 2)).toEqual([])
        expect((await predict(62)).map((row) => row.stationId)).toEqual([testStationId])
    })

    it('returns data in the specified timeframe when from and to query params are present', async () => {
        const now = DateTime.now().toUTC()

        await sendReportAt(now.minus({ hours: 2 }).toJSDate())
        await sendReportAt(now.minus({ minutes: 30 }).toJSDate())
        await sendReportAt(now.minus({ minutes: 10 }).toJSDate())

        setSystemTime(now.toJSDate())
        const from = now.minus({ minutes: 45 }).toISO()
        const to = now.minus({ minutes: 5 }).toISO()

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from!)}&to=${encodeURIComponent(to!)}`
        )

        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{
            timestamp: string
        }>

        const timestamps = body.map((item) => DateTime.fromISO(item.timestamp))

        expect(timestamps.length).toBe(2)
        expect(
            timestamps.every((timestamp) => timestamp >= DateTime.fromISO(from!) && timestamp <= DateTime.fromISO(to!))
        ).toBe(true)
    })

    it('returns data in the standard timeframe when query params are missing', async () => {
        const now = DateTime.now().toUTC()
        const { from, to } = getDefaultReportsRange(now)

        await sendReportAt(from.minus({ minutes: 10 }).toJSDate())
        await sendReportAt(from.plus({ minutes: 10 }).toJSDate())

        setSystemTime(now.toJSDate())
        const response = await appRequestWithRedirect('/reports')

        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{
            timestamp: string
        }>

        const timestamps = body.map((item) => DateTime.fromISO(item.timestamp))

        expect(timestamps.length).toBe(1)
        expect(timestamps[0] >= from && timestamps[0] <= to).toBe(true)
    })

    describe('D1 report read failures', () => {
        afterEach(() => {
            vi.restoreAllMocks()
        })

        const failReads = (message: string, failures: number) => {
            const prepare = env.DB.prepare.bind(env.DB)
            const attempts = vi.fn()
            vi.spyOn(env.DB, 'prepare').mockImplementation((query) => {
                const statement = prepare(query)
                if (!query.includes('from "reports" where ("reports"."timestamp"')) return statement

                const bind = statement.bind.bind(statement)
                vi.spyOn(statement, 'bind').mockImplementation((...params) => {
                    attempts()
                    const bound = bind(...params)
                    if (attempts.mock.calls.length <= failures) {
                        vi.spyOn(bound, 'raw').mockRejectedValue(new Error(message))
                    }
                    return bound
                })
                return statement
            })
            return attempts
        }

        it.each([
            'D1_ERROR: Network connection lost.',
            'D1_ERROR: Internal error while starting up D1 DB storage caused object to be reset; reference = test',
            'D1_ERROR: D1 DB is overloaded. Requests queued for too long.',
            'D1_ERROR: Currently processing a long-running import.',
        ])('returns an uncached 503 without replaying %s', async (message) => {
            const attempts = failReads(message, 1)
            const response = await appRequestWithRedirect('/reports')
            expect(response.status).toBe(503)
            expect(response.headers.get('Retry-After')).toBe('1')
            expect(response.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After')
            expect(response.headers.get('Cache-Control')).toContain('no-store')
            expect(await response.json()).toMatchObject({ details: { internal_code: 'REPORT_READ_UNAVAILABLE' } })
            expect(attempts).toHaveBeenCalledTimes(1)
        })

        it.each(['station', 'risk'])('lets the client retry a %s read after a disconnect', async (scope) => {
            await sendReportAt(new Date())
            const attempts = failReads('D1_ERROR: Network connection lost.', 1)
            const path = scope === 'station' ? `/reports/${testStationId}` : '/risk'
            const response = await appRequestWithRedirect(path)
            expect(response.status).toBe(503)
            expect(response.headers.get('Retry-After')).toBe('1')
            expect(response.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After')
            expect(response.headers.get('Cache-Control')).toContain('no-store')
            expect(attempts).toHaveBeenCalledTimes(1)
            const retry = await appRequestWithRedirect(path)
            expect(retry.status).toBe(200)
            if (scope === 'station') expect(await getRealReports(retry)).toMatchObject([{ stationId: testStationId }])
        })

        it('keeps unexpected SQL failures visible without a retry hint', async () => {
            const attempts = failReads('D1_ERROR: no such table: reports', 1)
            const response = await appRequestWithRedirect('/reports')
            expect(response.status).toBe(500)
            expect(response.headers.get('Retry-After')).toBeNull()
            expect(attempts).toHaveBeenCalledTimes(1)
        })
    })

    it('returns 400 when from is after to', async () => {
        const now = DateTime.now().toUTC()
        const from = now
        const to = now.minus({ hours: 1 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(400)
    })

    it('returns 400 when timeframe is longer than the maximum', async () => {
        const now = DateTime.now().toUTC()
        const from = now.minus({ days: MAX_REPORTS_TIMEFRAME + 1 }).toISO()
        const to = now.toISO()

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from!)}&to=${encodeURIComponent(to!)}`
        )

        expect(response.status).toBe(400)
    })
})

describe('Report history age limit', () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const now = new Date('2026-05-20T12:00:00.000Z')
    const ago = (millis: number) => new Date(now.getTime() - millis).toISOString()
    const routes = () => ['/reports', `/reports/${testStationId}`]
    const window = (fromAge: number, toAge: number) => `from=${ago(fromAge)}&to=${ago(toAge)}`

    beforeEach(() => setSystemTime(now))
    afterEach(() => {
        setSystemTime()
        vi.restoreAllMocks()
    })

    const expectTooOld = async (response: Response) => {
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ details: { internal_code: 'REPORT_HISTORY_TOO_OLD' } })
        expect(response.headers.get('Cache-Control')).toBe('no-store')
        expect(response.headers.get('Cloudflare-CDN-Cache-Control')).toBeNull()
        expect(response.headers.get('Cache-Tag')).toBeNull()
    }

    it('serves a window starting exactly at the limit', async () => {
        for (const route of routes()) {
            const response = await appRequestWithRedirect(`${route}?${window(MAX_REPORTS_AGE_MS, 2 * DAY_MS)}`)
            expect(response.status).toBe(200)
        }
    })

    it('refuses a window starting just beyond the limit, even if it ends within it', async () => {
        for (const route of routes()) {
            await expectTooOld(await appRequestWithRedirect(`${route}?${window(MAX_REPORTS_AGE_MS + 1, 2 * DAY_MS)}`))
        }
    })

    it('refuses a very old window without logging it as an error', async () => {
        const errors = vi.spyOn(console, 'error')

        for (const route of routes()) {
            await expectTooOld(await appRequestWithRedirect(`${route}?${window(400 * DAY_MS, 399 * DAY_MS)}`))
        }

        expect(errors).not.toHaveBeenCalled()
    })

    it('serves the seven day window the app asks for', async () => {
        await sendReportAt(new Date(now.getTime() - 6 * DAY_MS))
        setSystemTime(now)

        for (const route of routes()) {
            const response = await appRequestWithRedirect(`${route}?${window(7 * DAY_MS, 0)}`)
            expect(response.status).toBe(200)
            expect(await getRealReports(response)).toContainEqual(
                expect.objectContaining({ stationId: testStationId, timestamp: ago(6 * DAY_MS) })
            )
        }
    })

    it('returns nothing older than the start of a window lying partly in the future', async () => {
        const response = await appRequestWithRedirect(`/reports?${window(DAY_MS, -5 * DAY_MS)}`)

        expect(response.status).toBe(200)
        const reports = await getRealReports(response)
        expect(reports.every((report) => report.timestamp >= ago(DAY_MS))).toBe(true)
    })

    it.each([
        ['an offset timestamp', 'from=2025-01-01T00:00:00%2B14:00&to=2025-01-02T00:00:00%2B14:00'],
        ['a repeated from', `from=${ago(DAY_MS)}&from=2025-01-01T00:00:00.000Z&to=${ago(0)}`],
        ['a lone from', 'from=2025-01-01T00:00:00.000Z'],
        ['a lone to', 'to=2025-01-01T00:00:00.000Z'],
        ['an old window in live mode', 'mode=live&from=2025-01-01T00:00:00.000Z&to=2025-01-02T00:00:00.000Z'],
    ])('rejects %s', async (_label, query) => {
        for (const route of routes()) {
            expect((await appRequestWithRedirect(`${route}?${query}`)).status).toBe(400)
        }
    })
})

describe('Predicted reports', () => {
    let allStationIds: string[]

    beforeAll(async () => {
        const longest = await findLongestLine()
        testLineId = longest.lineId
        allStationIds = longest.stationIds.slice(0, 12)
    })

    beforeEach(async () => {
        await db.delete(reports)
    })

    afterEach(async () => {
        await db.delete(reports)
        Settings.now = () => Date.now()
        setSystemTime()
    })

    it('ensures predicted reports have unique station IDs and do not overlap with real reports', async () => {
        const from = DateTime.now().toUTC().minus({ hours: 1 })

        // Create 2 real reports for specific stations (this will trigger predicted reports since threshold is higher)
        const realStationIds = [allStationIds[0], allStationIds[1]]

        for (const stationId of realStationIds) {
            await sendReportRequest({ stationId, lineId: testLineId, directionId: stationId, source: 'web_app' })
        }

        // Set 'to' after creating reports to ensure they're captured
        const to = DateTime.now().toUTC().plus({ seconds: 5 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{
            stationId: string
            isPredicted: boolean
        }>

        const predictedReports = body.filter((r) => r.isPredicted)
        const nonPredictedReports = body.filter((r) => !r.isPredicted)

        // Test 1: Predicted reports exclude station IDs of non-predicted reports
        const nonPredictedStationIds = new Set(nonPredictedReports.map((r) => r.stationId))
        const predictedStationIds = predictedReports.map((r) => r.stationId)

        for (const predictedStationId of predictedStationIds) {
            expect(nonPredictedStationIds.has(predictedStationId)).toBe(false)
        }

        // Test 2: Predicted reports have unique station IDs (no duplicates)
        const uniquePredictedStationIds = new Set(predictedStationIds)
        expect(uniquePredictedStationIds.size).toBe(predictedStationIds.length)
    })

    it('allows non-predicted reports to have duplicate station IDs', async () => {
        const from = DateTime.now().toUTC().minus({ hours: 1 })

        // Create multiple reports for the same station at different times
        const stationId = allStationIds[0]

        for (let i = 0; i < 3; i++) {
            await sendReportRequest({ stationId, lineId: testLineId, directionId: stationId, source: 'web_app' })
        }

        // Set 'to' after creating reports to ensure they're captured
        const to = DateTime.now().toUTC().plus({ seconds: 5 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{
            stationId: string
            isPredicted: boolean
        }>

        const nonPredictedReports = body.filter((r) => !r.isPredicted)

        // Test 3: Non-predicted reports can have duplicate station IDs
        const nonPredictedStationIds = nonPredictedReports.map((r) => r.stationId)
        const uniqueNonPredictedStationIds = new Set(nonPredictedStationIds)

        // Should have duplicates (more reports than unique station IDs)
        expect(nonPredictedStationIds.length).toBeGreaterThan(uniqueNonPredictedStationIds.size)
        expect(nonPredictedStationIds.filter((id) => id === stationId).length).toBe(3)
    })

    it('prevents same station from appearing as both predicted and non-predicted', async () => {
        const from = DateTime.now().toUTC().minus({ hours: 1 })

        // Create a real report for one station
        const realStationId = allStationIds[0]

        await sendReportRequest({
            stationId: realStationId,
            lineId: testLineId,
            directionId: realStationId,
            source: 'web_app',
        })

        // Set 'to' after creating reports to ensure they're captured
        const to = DateTime.now().toUTC().plus({ seconds: 5 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{
            stationId: string
            isPredicted: boolean
        }>

        // Group reports by station ID
        const stationReports = body.reduce(
            (acc, report) => {
                if (!acc[report.stationId]) {
                    acc[report.stationId] = []
                }
                acc[report.stationId].push(report)
                return acc
            },
            {} as Record<string, Array<{ stationId: string; isPredicted: boolean }>>
        )

        // For each station, all reports must be either all predicted or all non-predicted
        // (no mixing of predicted and non-predicted for the same station)
        Object.entries(stationReports).forEach(([, reportsForStation]) => {
            const isPredictedValues = reportsForStation.map((r) => r.isPredicted)
            const allSame = isPredictedValues.every((val) => val === isPredictedValues[0])

            expect(allSame).toBe(true)
        })
    })

    it('returns one predicted station per gap, most reported first', async () => {
        const now = DateTime.fromISO('2024-01-15T14:00:00.000Z', { zone: 'utc' })
        const threshold = 7
        const stations = allStationIds.slice(0, threshold + 1)
        expect(stations.length).toBe(threshold + 1)

        // Higher index means fewer reports and a newer latest report, so recency cannot imitate this order.
        for (let index = 0; index < stations.length; index++) {
            const count = stations.length - index
            const latest = now.minus({ days: 20 }).plus({ hours: index })
            for (let offset = 0; offset < count; offset++) {
                await sendReportAt(latest.minus({ minutes: offset }).toJSDate(), stations[index], testLineId)
            }
        }

        setSystemTime(now.toJSDate())
        const from = now.minus({ minutes: 30 })
        const to = now.plus({ minutes: 30 })
        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)
        const body = (await response.json()) as Array<{
            stationId: string
            lineId: string | null
            directionId: string | null
            isPredicted: boolean
            expiresAt: string | null
        }>
        const predictedReports = body.filter((report) => report.isPredicted)

        expect(predictedReports.map((report) => report.stationId)).toEqual(stations.slice(0, threshold))
        expect(new Set(predictedReports.map((report) => report.stationId)).size).toBe(predictedReports.length)
        expect(predictedReports.every((report) => report.isPredicted)).toBe(true)
        expect(predictedReports.every((report) => report.lineId === null && report.directionId === null)).toBe(true)
        expect(predictedReports.every((report) => report.expiresAt === null)).toBe(true)
        expect(body.filter((report) => !report.isPredicted)).toEqual([])
    })

    it('uses the next stations and counts multiple live reports at one station once', async () => {
        const now = DateTime.fromISO('2024-01-15T14:00:00.000Z', { zone: 'utc' })
        const threshold = 7
        const stations = allStationIds.slice(0, threshold)
        expect(stations.length).toBe(threshold)

        for (let index = 0; index < stations.length; index++) {
            const count = stations.length - index
            const latest = now.minus({ days: 20 }).plus({ hours: index })
            for (let offset = 0; offset < count; offset++) {
                await sendReportAt(latest.minus({ minutes: offset }).toJSDate(), stations[index], testLineId)
            }
        }

        await sendReportAt(now.minus({ seconds: 30 }).toJSDate(), stations[0], testLineId)
        await sendReportAt(now.toJSDate(), stations[0], testLineId)
        setSystemTime(now.toJSDate())

        const response = await appRequestWithRedirect('/reports?mode=live')
        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{
            stationId: string
            isPredicted: boolean
        }>
        const predictedReports = body.filter((report) => report.isPredicted)
        const liveStationIds = new Set(body.filter((report) => !report.isPredicted).map((report) => report.stationId))

        expect(body.filter((report) => !report.isPredicted)).toHaveLength(2)
        expect(liveStationIds).toEqual(new Set([stations[0]]))
        expect(predictedReports.map((report) => report.stationId)).toEqual(stations.slice(1))
        expect(predictedReports.every((report) => report.isPredicted)).toBe(true)
        expect(predictedReports.every((report) => !liveStationIds.has(report.stationId))).toBe(true)
    })

    it('breaks equal station counts by the newest report, then by station id', async () => {
        const now = DateTime.fromISO('2024-01-15T14:00:00.000Z', { zone: 'utc' })
        const [low, mid, high, extra] = [...allStationIds].sort().slice(0, 4)
        expect(extra).toBeDefined()

        const seedPair = async (stationId: string, latest: DateTime) => {
            await sendReportAt(latest.minus({ hours: 1 }).toJSDate(), stationId, testLineId)
            await sendReportAt(latest.toJSDate(), stationId, testLineId)
        }

        const newest = now.minus({ days: 11 })
        const tied = now.minus({ days: 12 })
        const oldest = now.minus({ days: 13 })
        await seedPair(mid, newest)
        await seedPair(low, tied)
        await seedPair(extra, tied)
        await seedPair(high, oldest)

        setSystemTime(now.toJSDate())
        const from = now.minus({ minutes: 30 })
        const to = now.plus({ minutes: 30 })
        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)
        const body = (await response.json()) as Array<{ stationId: string; isPredicted: boolean }>
        const predictedReports = body.filter((report) => report.isPredicted)

        expect(predictedReports.map((report) => report.stationId)).toEqual([mid, low, extra, high])
        expect(predictedReports.every((report) => report.isPredicted)).toBe(true)
    })
})

describe('Predicted reports threshold', () => {
    const originalZone = Settings.defaultZone
    let testStations: string[]

    const seedHistoricalData = async () => {
        const historicalMonday = DateTime.utc(2024, 1, 8)
        for (let hour = 0; hour < 24; hour++) {
            await sendReportAt(
                historicalMonday.set({ hour }).toJSDate(),
                testStations[hour % Math.min(testStations.length, 5)],
                testLineId
            )
        }
    }

    beforeAll(async () => {
        const [line] = await db.select({ id: lines.id }).from(lines).limit(1)
        testLineId = line.id

        const stationsOnLine = await db
            .select({ stationId: lineStations.stationId })
            .from(lineStations)
            .where(eq(lineStations.lineId, testLineId))
            .limit(10)

        testStations = stationsOnLine.map((s) => s.stationId)
        await seedHistoricalData()
    })

    beforeEach(() => {
        Settings.now = () => Date.now()
        setSystemTime()

        const samples = [0, 0.49, 0.99]
        let sampleIndex = 0
        vi.spyOn(Math, 'random').mockImplementation(() => samples[sampleIndex++ % samples.length])
    })

    afterEach(() => {
        vi.restoreAllMocks()
        Settings.defaultZone = originalZone
        Settings.now = () => Date.now()
        setSystemTime()
    })

    afterAll(async () => {
        await db.delete(reports)
        Settings.now = () => Date.now()
        setSystemTime()
    })

    it.each([
        ['2024-01-15T07:00:00Z', 8, 1, 5],
        ['2024-07-15T06:00:00Z', 8, 1, 5],
        ['2024-07-15T18:00:00Z', 20, 1, 3],
        ['2024-07-15T19:00:00Z', 21, 1, 2],
        ['2024-07-13T22:30:00Z', 0, 7, 1],
        ['2024-07-14T10:00:00Z', 12, 7, 4],
        ['2024-03-31T00:30:00Z', 1, 7, 1],
        ['2024-03-31T01:30:00Z', 3, 7, 1],
        ['2024-10-27T00:30:00Z', 2, 7, 1],
        ['2024-10-27T01:30:00Z', 2, 7, 1],
    ])('uses city service hours at %s in both reports endpoints', async (instant, hour, weekday, threshold) => {
        const now = DateTime.fromISO(instant, { zone: 'utc' })
        setSystemTime(now.toJSDate())
        const getReports = vi.spyOn(ReportsService.prototype, 'getReports')

        // Force an unrelated ambient zone even when workerd ignores the host's TZ.
        for (const processZone of ['UTC', 'Europe/Berlin', 'America/Los_Angeles']) {
            Settings.defaultZone = processZone
            for (const city of ['berlin', 'hamburg', 'leipzig']) {
                for (const path of ['/reports', `/reports/${testStations[0]}`]) {
                    const response = await appRequestWithRedirect(`${path}?city=${city}`)
                    expect(response.status).toBe(200)
                    const currentTime = getReports.mock.lastCall![0].currentTime
                    expect(currentTime.zoneName).toBe('Europe/Berlin')
                    expect(currentTime.toMillis()).toBe(now.toMillis())
                    expect(currentTime.hour).toBe(hour)
                    expect(currentTime.weekday).toBe(weekday)
                    const body = (await response.json()) as Array<{ isPredicted: boolean; stationId: string }>
                    const cityTarget = city === 'leipzig' && weekday >= 6 ? 1 : threshold
                    expect(body).toHaveLength(path === '/reports' ? cityTarget : 1)
                    expect(body.every((report) => report.isPredicted)).toBe(true)
                    if (path !== '/reports') {
                        expect(body.every((report) => report.stationId === testStations[0])).toBe(true)
                    }
                }
            }
        }
    })

    it('returns more predicted reports during peak hours than night hours', async () => {
        // Test peak hours - Monday at 15:00 (threshold should be 7)
        const mondayAfternoon = DateTime.utc(2024, 1, 15, 15, 0)
        Settings.now = () => mondayAfternoon.toMillis()

        const fromPeak = mondayAfternoon.minus({ hours: 1 })
        const toPeak = mondayAfternoon.plus({ hours: 1 })

        const responsePeak = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(fromPeak.toISO()!)}&to=${encodeURIComponent(toPeak.toISO()!)}`
        )

        expect(responsePeak.status).toBe(200)
        const peakBody = (await responsePeak.json()) as Array<{ isPredicted: boolean }>
        const peakTotal = peakBody.length

        // Test night hours - Tuesday at 2:00 AM (threshold should be 1)
        const tuesdayNight = DateTime.utc(2024, 1, 16, 2, 0)
        Settings.now = () => tuesdayNight.toMillis()

        const fromNight = tuesdayNight.minus({ hours: 1 })
        const toNight = tuesdayNight.plus({ hours: 1 })

        const responseNight = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(fromNight.toISO()!)}&to=${encodeURIComponent(toNight.toISO()!)}`
        )

        expect(responseNight.status).toBe(200)
        const nightBody = (await responseNight.json()) as Array<{ isPredicted: boolean }>
        const nightTotal = nightBody.length

        // Peak hours should have more reports than night hours
        expect(peakTotal).toBeGreaterThan(nightTotal)
        expect(nightTotal).toBeGreaterThanOrEqual(1) // At least meets minimum threshold
        expect(peakTotal).toBeGreaterThanOrEqual(2) // Should have more than night
    })

    it('respects threshold limits across different times of day', async () => {
        // Test multiple times to verify threshold is respected
        const times = [
            { time: DateTime.utc(2024, 1, 15, 2, 0), minExpected: 1, maxExpected: 2 }, // 2am night
            { time: DateTime.utc(2024, 1, 15, 12, 0), minExpected: 2, maxExpected: 7 }, // noon peak
        ]

        for (const { time, minExpected, maxExpected } of times) {
            Settings.now = () => time.toMillis()

            const from = time.minus({ hours: 1 })
            const to = time.plus({ hours: 1 })

            const response = await appRequestWithRedirect(
                `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as Array<{ isPredicted: boolean }>
            const total = body.length

            // Verify threshold is respected
            expect(total).toBeGreaterThanOrEqual(minExpected)
            expect(total).toBeLessThanOrEqual(maxExpected)
        }
    })

    it('prioritizes placing predicted report timestamps early in the time range to appear old', async () => {
        // Mock time to Monday at 12:00
        const mondayNoon = DateTime.utc(2024, 1, 15, 12, 0)
        Settings.now = () => mondayNoon.toMillis()

        // Query for a 2-hour window
        const from = mondayNoon.minus({ hours: 1 })
        const to = mondayNoon.plus({ hours: 1 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{
            timestamp: string
            isPredicted: boolean
        }>

        const predictedReports = body.filter((r) => r.isPredicted)

        // Should have some predicted reports
        expect(predictedReports.length).toBeGreaterThan(0)

        // Calculate time boundaries
        const rangeMillis = to.toMillis() - from.toMillis()
        const firstQuarterEnd = from.plus({ milliseconds: rangeMillis / 4 })
        const midpoint = from.plus({ milliseconds: rangeMillis / 2 })

        // Count timestamps in each section
        const inFirstQuarter = predictedReports.filter((r) => {
            const reportTime = DateTime.fromISO(r.timestamp)
            return reportTime >= from && reportTime <= firstQuarterEnd
        }).length

        const beforeMidpoint = predictedReports.filter((r) => {
            const reportTime = DateTime.fromISO(r.timestamp)
            return reportTime >= from && reportTime <= midpoint
        }).length

        expect(inFirstQuarter).toBe(predictedReports.length)
        expect(beforeMidpoint).toBe(predictedReports.length)

        // All timestamps should be within the valid range
        for (const report of predictedReports) {
            const reportTime = DateTime.fromISO(report.timestamp)
            expect(reportTime >= from).toBe(true)
            expect(reportTime <= to).toBe(true)
        }
    })
})

describe('Reports by station route', () => {
    let stationOneId: string
    let stationTwoId: string
    let lineId: string

    beforeAll(async () => {
        const [line] = await db.select({ id: lines.id }).from(lines).limit(1)
        lineId = line.id

        const stationRows = await db
            .select({ stationId: lineStations.stationId })
            .from(lineStations)
            .where(eq(lineStations.lineId, lineId))
            .limit(2)
        if (stationRows.length < 2) {
            throw new Error('expected at least two stations on the selected line')
        }
        stationOneId = stationRows[0].stationId
        stationTwoId = stationRows[1].stationId
    })

    beforeEach(async () => {
        await db.delete(reports)
    })

    afterEach(async () => {
        await db.delete(reports)
        Settings.now = () => Date.now()
        setSystemTime()
    })

    it('returns only reports for the requested station in the given timeframe', async () => {
        const now = DateTime.utc(2024, 6, 15, 12, 0, 0)
        const from = now.minus({ minutes: 45 })
        const to = now.plus({ minutes: 1 })

        await sendReportAt(now.minus({ minutes: 30 }).toJSDate(), stationOneId, lineId)
        await sendReportAt(now.minus({ minutes: 20 }).toJSDate(), stationOneId, lineId)
        await sendReportAt(now.minus({ minutes: 10 }).toJSDate(), stationTwoId, lineId)

        setSystemTime(now.toJSDate())

        const response = await appRequestWithRedirect(
            `/reports/${stationOneId}?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{ stationId: string }>

        expect(body.length).toBe(2)
        expect(body.every((report) => report.stationId === stationOneId)).toBe(true)
    })

    it('fills up with predicted reports when there are not enough real reports for the requested station', async () => {
        // Mock time to peak hours so the threshold is high (7 reports)
        const mondayNoon = DateTime.utc(2024, 1, 15, 12, 0)

        // History for the requested station sits outside the query window, so the scoped
        // lookup still has a sample to predict from.
        for (let weeksAgo = 1; weeksAgo <= 2; weeksAgo++) {
            const historicalTime = mondayNoon.minus({ weeks: weeksAgo })
            await sendReportAt(historicalTime.toJSDate(), stationOneId, lineId)
            await sendReportAt(historicalTime.minus({ minutes: 5 }).toJSDate(), stationOneId, lineId)
            await sendReportAt(historicalTime.minus({ minutes: 10 }).toJSDate(), stationOneId, lineId)
        }

        // City-wide history favors another station. A scoped lookup must still use the
        // requested station's history rather than predict globally and discard the result.
        for (let reportIndex = 0; reportIndex < 8; reportIndex++) {
            await sendReportAt(mondayNoon.minus({ weeks: 1, minutes: reportIndex }).toJSDate(), stationTwoId, lineId)
        }

        setSystemTime(mondayNoon.toJSDate())

        // No real reports for stationOneId exist in the query timeframe
        const from = mondayNoon.minus({ hours: 1 })
        const to = mondayNoon.plus({ hours: 1 })

        const response = await appRequestWithRedirect(
            `/reports/${stationOneId}?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)

        const body = (await response.json()) as Array<{
            stationId: string
            isPredicted: boolean
        }>

        // The response should contain predicted reports to fill up toward the threshold
        const predictedReports = body.filter((r) => r.isPredicted)
        expect(predictedReports.length).toBeGreaterThan(0)

        // All predicted reports must be for the requested station
        expect(predictedReports.every((r) => r.stationId === stationOneId)).toBe(true)
    })
})

describe('GET reports default-window routing', () => {
    beforeEach(async () => {
        await db.delete(reports)
    })

    afterEach(() => {
        Settings.now = () => Date.now()
        setSystemTime()
    })

    it('serves explicit rolling 1h requests fresh', async () => {
        const now = DateTime.utc(2024, 1, 15, 12, 0, 0)
        setSystemTime(now.toJSDate())
        const payload = await getValidReportPayload()
        const routeApp = createApp()

        await sendReportAt(now.minus({ minutes: 30 }).toJSDate(), payload.stationId, payload.lineId)

        setSystemTime(now.toJSDate())

        const first = await appRequestWithRedirect('/reports', undefined, routeApp)
        expect(first.status).toBe(200)
        expect(first.headers.get('Cache-Control')).toBe('no-store')
        expect((await getRealReports(first)).length).toBe(1)

        await sendReportAt(now.minus({ minutes: 10 }).toJSDate(), payload.stationId, payload.lineId)

        setSystemTime(now.toJSDate())
        const to = now
        const from = now.minus(DEFAULT_REPORTS_TIMEFRAME)

        const second = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(toIsoSeconds(from))}&to=${encodeURIComponent(toIsoSeconds(to))}`,
            undefined,
            routeApp
        )

        expect(second.status).toBe(200)
        expect((await getRealReports(second)).length).toBe(2)
    })

    it('serves non-default ranges fresh', async () => {
        const now = DateTime.now().toUTC()
        setSystemTime(now.toJSDate())
        const payload = await getValidReportPayload()
        const routeApp = createApp()
        const writerApp = createApp()

        expect((await sendReportRequest(payload, writerApp)).status).toBe(200)

        const first = await appRequestWithRedirect('/reports', undefined, routeApp)
        expect(first.status).toBe(200)
        expect((await getRealReports(first)).length).toBe(1)

        expect((await sendReportRequest(payload, writerApp)).status).toBe(200)
        const to = now
        const from = now.minus({ minutes: 30 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(toIsoSeconds(from))}&to=${encodeURIComponent(toIsoSeconds(to))}`,
            undefined,
            routeApp
        )

        expect(response.status).toBe(200)
        expect((await getRealReports(response)).length).toBe(2)
    })

    it('reflects newly posted reports in the default window', async () => {
        const now = DateTime.now().toUTC()
        setSystemTime(now.toJSDate())
        const payload = await getValidReportPayload()

        const routeApp = createApp()

        expect((await sendReportRequest(payload, routeApp)).status).toBe(200)

        const first = await appRequestWithRedirect('/reports', undefined, routeApp)
        expect(first.status).toBe(200)
        expect((await getRealReports(first)).length).toBe(1)

        const postResponse = await sendReportRequest(payload, routeApp)
        expect(postResponse.status).toBe(200)

        const second = await appRequestWithRedirect('/reports', undefined, routeApp)
        expect(second.status).toBe(200)
        expect((await getRealReports(second)).length).toBe(2)
    })
})

describe('Report decay', () => {
    beforeEach(async () => {
        await db.delete(reports)
    })

    afterEach(async () => {
        await db.delete(reports)
        Settings.now = () => Date.now()
        setSystemTime()
    })

    it('stamps real reports with an expiry, in the past once they are no longer live', async () => {
        const now = DateTime.utc(2024, 1, 15, 12, 0, 0)

        // Well within the burst-adaptive ttl (max 45min in a quiet period)
        await sendReportAt(now.minus({ minutes: 10 }).toJSDate())
        // Past its ttl, so it is no longer live — but still returned
        await sendReportAt(now.minus({ minutes: 70 }).toJSDate())

        setSystemTime(now.toJSDate())
        const from = now.minus({ hours: 4 })
        const to = now.plus({ minutes: 1 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)
        const realReports = await getRealReports(response)

        expect(realReports.length).toBe(2)

        const expiries = realReports.map((report) => new Date(report.expiresAt!).getTime() > now.toMillis()).sort()
        expect(expiries).toEqual([false, true])
    })

    // The line/station panels ask for the last 24h and the station counter for the last 7d, through
    // this same endpoint. Every report in those windows is long expired, so annotating rather than
    // dropping is what keeps them populated.
    it('returns long-expired reports so historical windows are not emptied', async () => {
        const now = DateTime.utc(2024, 1, 15, 12, 0, 0)

        for (const hoursAgo of [2, 6, 20]) {
            await sendReportAt(now.minus({ hours: hoursAgo }).toJSDate())
        }

        setSystemTime(now.toJSDate())
        // The older 24h-to-1h remainder slice the frontend fetches alongside the live last hour.
        const from = now.minus({ hours: 24 })
        const to = now.minus({ hours: 1 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)
        const realReports = await getRealReports(response)

        expect(realReports.length).toBe(3)
        expect(realReports.every((report) => new Date(report.expiresAt!).getTime() <= now.toMillis())).toBe(true)
    })

    // Historical windows count expired reports too; only the live map fills gaps left by expiry.
    it('does not backfill a historical window that already has real reports', async () => {
        const now = DateTime.utc(2024, 1, 15, 12, 0)

        for (const hoursAgo of [2, 6, 20]) {
            await sendReportAt(now.minus({ hours: hoursAgo }).toJSDate())
        }

        setSystemTime(now.toJSDate())
        const from = now.minus({ hours: 24 })
        const to = now.minus({ hours: 1 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)
        const body = (await response.json()) as Array<{ isPredicted: boolean }>

        expect(body.filter((report) => report.isPredicted)).toHaveLength(0)
    })

    it('gives predicted reports no expiry at all', async () => {
        const mondayNoon = DateTime.utc(2024, 1, 15, 12, 0) // peak hours -> high predicted threshold

        // Historic reports at the same time-of-day in past weeks so the prediction algorithm has
        // A pattern to guess from.
        for (let weeksAgo = 1; weeksAgo <= 2; weeksAgo++) {
            const historicTime = mondayNoon.minus({ weeks: weeksAgo })
            await sendReportAt(historicTime.toJSDate())
            await sendReportAt(historicTime.minus({ minutes: 5 }).toJSDate())
        }

        setSystemTime(mondayNoon.toJSDate())

        const from = mondayNoon.minus({ hours: 1 })
        const to = mondayNoon.plus({ hours: 1 })

        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(to.toISO()!)}`
        )

        expect(response.status).toBe(200)
        const body = (await response.json()) as Array<{ isPredicted: boolean; expiresAt: string | null }>
        const predicted = body.filter((report) => report.isPredicted)

        expect(predicted.length).toBeGreaterThan(0)
        expect(predicted.every((report) => report.expiresAt === null)).toBe(true)
    })
})
