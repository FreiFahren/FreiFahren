import { and, count, gte, sql } from 'drizzle-orm'
import { DateTime } from 'luxon'
import { z } from 'zod'

import { DbConnection, reports } from '../../db'
import type { TransitNetworkDataService } from '../transit/transit-network-data-service'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

// Capped at 30 days: longer windows would group too much history on every cache miss.
export const REPORT_SUMMARY_PERIODS = ['24h', '7d', '30d'] as const
export type ReportSummaryPeriod = (typeof REPORT_SUMMARY_PERIODS)[number]

const PERIOD_DURATION_MS: Record<ReportSummaryPeriod, number> = {
    '24h': DAY_MS,
    '7d': 7 * DAY_MS,
    '30d': 30 * DAY_MS,
}

// UTC quarter-hours preserve local hour boundaries, including DST and fractional offsets.
const QUARTER_HOUR_MS = 15 * 60 * 1000
const quarterHourBucket = sql<number>`cast(${reports.timestamp} / ${sql.raw(String(QUARTER_HOUR_MS))} as integer)`

export const reportSummarySchema = z.object({
    period: z.enum(REPORT_SUMMARY_PERIODS),
    range: z.object({
        start: z.iso.datetime(),
        end: z.iso.datetime(),
    }),
    timezone: z.string(),
    reportCount: z.number().int().nonnegative(),
    lines: z.array(
        z.object({
            key: z.string(),
            name: z.string(),
            score: z.number().nonnegative(),
            share: z.number().min(0).max(1),
            // Score per local hour of day, 0–23.
            hours: z.array(z.number().nonnegative()).length(24),
        })
    ),
})

export type ReportSummary = z.infer<typeof reportSummarySchema>

const round = (value: number) => Math.round(value * 1000) / 1000

// Real-world offset changes (DST included) happen on whole UTC hours, so the zone lookup is done
// Once per UTC hour rather than once per row; minutes keep fractional offsets right.
const createLocalHourOf = (timezone: string) => {
    const offsetByUtcHour = new Map<number, number>()
    return (bucket: number): number => {
        const utcHour = Math.floor((bucket * QUARTER_HOUR_MS) / HOUR_MS)
        let offsetMinutes = offsetByUtcHour.get(utcHour)
        if (offsetMinutes === undefined) {
            offsetMinutes = DateTime.fromMillis(utcHour * HOUR_MS, { zone: timezone }).offset
            offsetByUtcHour.set(utcHour, offsetMinutes)
        }
        const localMinutes = (bucket * QUARTER_HOUR_MS) / 60_000 + offsetMinutes
        return ((Math.floor(localMinutes / 60) % 24) + 24) % 24
    }
}

// Highest score first; ties fall back to the key so the order is stable between cache refreshes.
const byScore = <T extends { score: number }>([keyA, a]: [string, T], [keyB, b]: [string, T]) => {
    if (a.score !== b.score) return b.score - a.score
    if (keyA === keyB) return 0
    return keyA < keyB ? -1 : 1
}

export const computeReportSummary = async (
    db: DbConnection,
    transitNetworkDataService: TransitNetworkDataService,
    timezone: string,
    period: ReportSummaryPeriod,
    now: Date
): Promise<ReportSummary> => {
    const rangeStart = new Date(now.getTime() - PERIOD_DURATION_MS[period])

    // Grouped in SQL so a busy month never loads individual reports into the Worker.
    const [rows, lines, stations] = await Promise.all([
        db
            .select({
                lineId: reports.lineId,
                stationId: reports.stationId,
                bucket: quarterHourBucket,
                value: count(),
            })
            .from(reports)
            .where(and(gte(reports.timestamp, rangeStart), sql`${reports.trust} IS NOT 0`))
            .groupBy(reports.lineId, reports.stationId, quarterHourBucket),
        transitNetworkDataService.getLines(),
        transitNetworkDataService.getStations(),
    ])

    // Group by line key, not name: direction variants share a key, while same-number
    // services in different modes (e.g. a bus and a tram) keep separate keys.
    const keyByLineId = new Map(lines.map((line) => [line.id, line.key]))
    const nameByKey = new Map<string, string>()
    for (const line of lines) {
        if (!nameByKey.has(line.key)) nameByKey.set(line.key, line.name)
    }
    const byKey = new Map<string, { score: number; hours: number[] }>()
    const localHourOf = createLocalHourOf(timezone)

    let reportCount = 0
    for (const row of rows) {
        reportCount += row.value

        // A report naming a line counts fully for it. One without a line is spread evenly across
        // Every line the station serves, so a station on U2 and U3 adds half to each.
        const keys =
            row.lineId !== null
                ? [keyByLineId.get(row.lineId)].filter((key) => key !== undefined)
                : [
                      ...new Set(
                          (Object.hasOwn(stations, row.stationId) ? stations[row.stationId]!.lines : [])
                              .map((lineId) => keyByLineId.get(lineId))
                              .filter((key) => key !== undefined)
                      ),
                  ]
        if (keys.length === 0) continue

        const hour = localHourOf(row.bucket)
        const share = row.value / keys.length
        for (const key of keys) {
            let entry = byKey.get(key)
            if (entry === undefined) {
                entry = { score: 0, hours: Array.from({ length: 24 }, () => 0) }
                byKey.set(key, entry)
            }
            entry.score += share
            entry.hours[hour]! += share
        }
    }

    const totalScore = [...byKey.values()].reduce((sum, entry) => sum + entry.score, 0)
    return reportSummarySchema.parse({
        period,
        range: { start: rangeStart.toISOString(), end: now.toISOString() },
        timezone,
        reportCount,
        lines: [...byKey].sort(byScore).map(([key, entry]) => ({
            key,
            name: nameByKey.get(key) ?? key,
            score: round(entry.score),
            share: totalScore === 0 ? 0 : round(entry.score / totalScore),
            hours: entry.hours.map(round),
        })),
    })
}
