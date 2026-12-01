import { DateTime } from 'luxon'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { db, reports } from './test-db'
import { appRequestWithRedirect, findLongestLine, sendReportBurstAround, setSystemTime } from './test-utils'

type Report = { stationId: string; isPredicted: boolean }

describe('Predicted reports by time of day and recency', () => {
    let lineId: string
    let stations: string[]

    beforeAll(async () => {
        const longest = await findLongestLine()
        lineId = longest.lineId
        stations = longest.stationIds.slice(0, 4)
    })

    beforeEach(async () => {
        await db.delete(reports)
    })

    afterEach(async () => {
        await db.delete(reports)
        setSystemTime()
    })

    const seed = (stationId: string, center: DateTime, count: number) =>
        sendReportBurstAround({ center: center.toJSDate(), stationId, lineId, count })

    const predictedStations = async (now: DateTime) => {
        setSystemTime(now.toJSDate())
        const from = now.minus({ hours: 1 })
        const response = await appRequestWithRedirect(
            `/reports?from=${encodeURIComponent(from.toISO()!)}&to=${encodeURIComponent(now.toISO()!)}`
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as Report[]
        expect(body.every((report) => report.isPredicted)).toBe(true)
        // The line a prediction is likely on only feeds the risk layer; markers name no line.
        expect(body.every((report) => !('likelyLineId' in report))).toBe(true)
        return body.map((report) => report.stationId)
    }

    const now = DateTime.utc(2024, 1, 15, 14, 0)

    it('prefers a station reported around the requested hour over one reported more often far from it', async () => {
        const [atHour, twoHoursOff, sixHoursOff] = stations
        await seed(sixHoursOff, now.minus({ days: 1, hours: 6 }), 10)
        await seed(twoHoursOff, now.minus({ days: 1, hours: 2 }), 12)
        await seed(atHour, now.minus({ days: 1 }), 9)

        expect((await predictedStations(now)).slice(0, 2)).toEqual([atHour, twoHoursOff])
    })

    it('weighs a recent report above an equally timed one from two months ago', async () => {
        const [recent, old] = stations
        await seed(old, now.minus({ days: 60 }), 18)
        await seed(recent, now.minus({ days: 1 }), 6)

        expect(await predictedStations(now)).toEqual([recent, old])
    })

    it('measures the time of day distance across midnight on the city clock', async () => {
        const [justAfterMidnight, earlierEvening] = stations
        const lateEvening = DateTime.fromISO('2024-01-16T23:30', { zone: 'Europe/Berlin' })
        await seed(justAfterMidnight, DateTime.fromISO('2024-01-15T00:15', { zone: 'Europe/Berlin' }).toUTC(), 5)
        await seed(earlierEvening, DateTime.fromISO('2024-01-15T21:00', { zone: 'Europe/Berlin' }).toUTC(), 8)

        // Only one station is predicted this late, so the nearer time of day has to win it.
        expect(await predictedStations(lateEvening.toUTC())).toEqual([justAfterMidnight])
    })

    it('compares the time of day on the city clock across a daylight saving switch', async () => {
        const [sameLocalHour, sameUtcHour] = stations
        // 08:00 in Berlin is 06:00 UTC in summer time and 07:00 UTC in winter time.
        const winterMorning = DateTime.fromISO('2024-11-05T08:00', { zone: 'Europe/Berlin' })
        const summerMorning = DateTime.fromISO('2024-10-20T08:00', { zone: 'Europe/Berlin' })
        await seed(sameLocalHour, summerMorning.toUTC(), 5)
        await seed(sameUtcHour, summerMorning.plus({ hours: 1 }).toUTC(), 5)

        expect((await predictedStations(winterMorning.toUTC())).slice(0, 2)).toEqual([sameLocalHour, sameUtcHour])
    })
})
