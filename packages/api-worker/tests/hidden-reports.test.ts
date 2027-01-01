import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { db, reports } from './test-db'
import {
    appRequestWithRedirect,
    fakeReportGate,
    findLongestLine,
    resetTestEnv,
    sendReportAt,
    sendReportRequest,
    setSystemTime,
} from './test-utils'

// More than one read of report history returns.
const MANY_HIDDEN_REPORTS = 1001

describe('Reports hidden by the gate', () => {
    let lineId: string
    let stations: string[]

    beforeAll(async () => {
        const longest = await findLongestLine()
        lineId = longest.lineId
        stations = longest.stationIds.slice(0, 3)
    })

    beforeEach(async () => {
        await db.delete(reports)
    })

    afterEach(async () => {
        await db.delete(reports)
        resetTestEnv()
        setSystemTime()
    })

    const sendAt = async (timestamp: Date, stationId: string, count: number, trust: number | null) => {
        fakeReportGate.intakeTrust = trust
        for (let index = 0; index < count; index++) await sendReportAt(timestamp, stationId, lineId)
    }

    it('still predicts from visible reports when many newer reports are hidden', async () => {
        const [visible, alsoVisible, hidden] = stations
        await sendAt(new Date('2024-01-14T14:00:00Z'), visible, 2, 1)
        await sendAt(new Date('2024-01-14T14:05:00Z'), alsoVisible, 1, 1)
        await sendAt(new Date('2024-01-14T15:00:00Z'), hidden, MANY_HIDDEN_REPORTS, 0)
        setSystemTime(new Date('2024-01-15T14:00:00Z'))

        const response = await appRequestWithRedirect('/reports?mode=live')

        expect(response.status).toBe(200)
        const body = (await response.json()) as Array<{ stationId: string; isPredicted: boolean }>
        const predicted = body.filter((report) => report.isPredicted).map((report) => report.stationId)
        expect(predicted).toEqual([visible, alsoVisible])
    }, 60_000)

    it('keeps reports without a trust value in predictions', async () => {
        const [first, second] = stations
        await sendAt(new Date('2024-01-14T14:00:00Z'), first, 2, null)
        await sendAt(new Date('2024-01-14T14:05:00Z'), second, 1, null)
        setSystemTime(new Date('2024-01-15T14:00:00Z'))

        const response = await appRequestWithRedirect('/reports?mode=live')

        const body = (await response.json()) as Array<{ stationId: string; isPredicted: boolean }>
        const predicted = body.filter((report) => report.isPredicted).map((report) => report.stationId)
        expect(predicted).toEqual([first, second])
    })

    it('does not let hidden reports choose the station of a report that names only a line', async () => {
        const [visible, hidden] = stations
        const now = new Date('2024-01-15T14:00:00Z')
        await sendAt(now, visible, 1, 1)
        await sendAt(now, hidden, 3, 0)
        fakeReportGate.intakeTrust = 1

        const response = await sendReportRequest({ lineId, source: 'web_app' })

        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ stationId: visible })
    })
})
