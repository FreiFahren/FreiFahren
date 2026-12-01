import { and, desc, eq, gte, lte } from 'drizzle-orm'
import { DateTime } from 'luxon'

import { AppError } from '../../common/errors'
import { DbConnection, InsertReport, reports } from '../../db/'
import type { TransitNetworkDataService } from '../transit/transit-network-data-service'
import type { StationId } from '../transit/types'

import {
    assignLineIfSingleOption,
    clearStationReferenceIfNotOnLine,
    correctDirectionIfImplied,
    determineLineBasedOnStationAndDirection,
    guessStation,
    pipeAsync,
    RawReport,
    clearDirectionIfStationAndDirectionAreTheSame,
    ifDirectionPresentWithoutLineClearDirection,
    assertKnownStationReference,
} from './post-process-report'
import { annotateReportExpiry, isLive } from './report-decay'

const MIN_PREDICTED_REPORTS_THRESHOLD = 1
const MAX_PREDICTED_REPORTS_THRESHOLD = 7

const DAY_MS = 24 * 60 * 60 * 1000
const PREDICTION_HALF_LIFE_MS = 30 * DAY_MS
const PREDICTION_TIME_OF_DAY_SIGMA_HOURS = 1.5

// Hours between two times of day, wrapping at midnight (0 to 12).
const hoursBetweenTimesOfDay = (left: DateTime, right: DateTime): number => {
    const hourOfDay = (time: DateTime) => time.hour + time.minute / 60 + time.second / 3600
    const diff = Math.abs(hourOfDay(left) - hourOfDay(right))
    return Math.min(diff, 24 - diff)
}

type LuxonWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

const isWeekend = (weekday: LuxonWeekday): boolean => weekday === 6 || weekday === 7

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

const calculateBasePredictedReportsThreshold = (currentTime: DateTime): number => {
    const minutesPastMidnight = currentTime.hour * 60 + currentTime.minute

    const isSaturday = currentTime.weekday === 6

    if (minutesPastMidnight >= 18 * 60 && isSaturday && minutesPastMidnight < 24 * 60) {
        // On Saturdays, decrease linearly from 18:00 to 24:00
        return 7 - (minutesPastMidnight - 18 * 60) * (6.0 / (6 * 60))
    }

    if (minutesPastMidnight >= 18 * 60 && minutesPastMidnight < 21 * 60) {
        // On other days, decrease linearly from 18:00 to 21:00
        return 7 - (minutesPastMidnight - 18 * 60) * (6.0 / (3 * 60))
    }

    if (minutesPastMidnight >= 21 * 60 || minutesPastMidnight < 7 * 60) {
        // Stay at 1 between 21:00 to 7:00
        return 1
    }

    if (minutesPastMidnight >= 7 * 60 && minutesPastMidnight < 9 * 60) {
        // Increase linearly from 7:00 to 9:00
        return 1 + (minutesPastMidnight - 7 * 60) * (6.0 / (2 * 60))
    }

    return 7
}

const calculateWeekendAdjustment = (currentTime: DateTime, baseThreshold: number): number => {
    if (!isWeekend(currentTime.weekday as LuxonWeekday)) return 0

    const truncatedBase = Math.trunc(baseThreshold)
    return truncatedBase * 0.5
}

// Returns the integer threshold that controls how many predicted/historic reports we should show.
export const calculatePredictedReportsThreshold = (currentTime: DateTime): number => {
    const base = calculateBasePredictedReportsThreshold(currentTime)
    const adjustment = calculateWeekendAdjustment(currentTime, base)
    const threshold = base - adjustment

    return Math.trunc(clamp(threshold, MIN_PREDICTED_REPORTS_THRESHOLD, MAX_PREDICTED_REPORTS_THRESHOLD))
}

type RawReportSummary = Pick<typeof reports.$inferSelect, 'timestamp' | 'stationId' | 'directionId' | 'lineId'> & {
    isPredicted: boolean
}

type PredictionCandidate = {
    stationId: StationId
    timestamp: Date
    lineId: string | null
}

/*
 * `likelyLineId` is the line most often reported at the station, weighted like the station score.
 * It stays on the server: markers keep `lineId: null`, because a predicted report names no line.
 */
type PredictedReport = RawReportSummary & { likelyLineId: string | null }

/*
 * `expiresAt` is when the report stops counting as live (see report-decay.ts), serialised as an ISO
 * instant like `timestamp`. It can be in the past: a historical query returns reports that expired
 * long ago, and whether that matters is the caller's business. `null` means the report never
 * expires — only predicted reports, which stand in for missing data rather than describing an event
 * that ages.
 */
type ReportSummary = RawReportSummary & { expiresAt: Date | null }

export type ViewerContext = {
    minStationTrust: number
    clientHash?: string
    /*
     * Called when any report in the result failed the threshold, whether or not the viewer owned
     * a report there. The station-scoped route uses it to skip edge caching.
     *
     * It fires for an empty result too because the edge cache is keyed by URL, not by viewer.
     */
    onSuppressed?: () => void
}

type ScoredRow = {
    timestamp: Date
    stationId: string
    directionId: string | null
    lineId: string | null
    trust: number | null
    clientHash: string | null
}

// Pending rows are owner-only. Legacy null values retain their historical neutral weight.
// Avoid hiding a station when floating-point summation lands immediately below the threshold.
const TRUST_SUM_TOLERANCE = 1e-9
const CORROBORATION_WINDOW_MS = 45 * 60 * 1000

export const selectVisibleReports = (
    rows: ScoredRow[],
    viewer: ViewerContext,
    evidence: ScoredRow[] = rows
): { rows: ScoredRow[]; suppressed: boolean } => {
    const reportsByStation = new Map<string, ScoredRow[]>()
    for (const row of evidence) {
        const stationReports = reportsByStation.get(row.stationId) ?? []
        stationReports.push(row)
        reportsByStation.set(row.stationId, stationReports)
    }

    let suppressed = false
    const visible = rows.filter((row) => {
        if (row.trust === 0) {
            suppressed = true
            return viewer.clientHash !== undefined && row.clientHash === viewer.clientHash
        }

        if (viewer.minStationTrust <= 0) return true
        // Anchor corroboration to the sighting, so requesting more history cannot unlock an unrelated report.
        const timestamp = row.timestamp.getTime()
        const trust = (reportsByStation.get(row.stationId) ?? []).reduce(
            (sum, candidate) =>
                Math.abs(candidate.timestamp.getTime() - timestamp) <= CORROBORATION_WINDOW_MS
                    ? sum + (candidate.trust ?? 1)
                    : sum,
            0
        )
        if (trust >= viewer.minStationTrust - TRUST_SUM_TOLERANCE) return true

        // This report did not clear the bar, so what we return for it depends on who is asking —
        // True even when the answer is an empty list, which is why this is set before the ownership
        // Check rather than inside it.
        suppressed = true
        return viewer.clientHash !== undefined && row.clientHash === viewer.clientHash
    })

    return { rows: visible, suppressed }
}

export class ReportsService {
    constructor(
        private db: DbConnection,
        private transitNetworkDataService: TransitNetworkDataService
    ) {}

    async getRealReports({
        from,
        to,
        stationId,
        viewer,
    }: {
        from: DateTime
        to: DateTime
        stationId?: StationId
        viewer?: ViewerContext
    }): Promise<RawReportSummary[]> {
        const dbResults = await this.db
            .select({
                timestamp: reports.timestamp,
                stationId: reports.stationId,
                directionId: reports.directionId,
                lineId: reports.lineId,
                trust: reports.trust,
                clientHash: reports.clientHash,
            })
            .from(reports)
            .where(
                and(
                    gte(reports.timestamp, new Date(from.toMillis() - CORROBORATION_WINDOW_MS)),
                    lte(reports.timestamp, new Date(to.toMillis() + CORROBORATION_WINDOW_MS)),
                    stationId !== undefined ? eq(reports.stationId, stationId) : undefined
                )
            )

        // A confirmation just outside the displayed range still counts, but is not itself returned.
        const requestedReports = dbResults.filter(
            (row) => row.timestamp.getTime() >= from.toMillis() && row.timestamp.getTime() <= to.toMillis()
        )
        const visible = selectVisibleReports(requestedReports, viewer ?? { minStationTrust: 0 }, dbResults)
        if (visible.suppressed) viewer?.onSuppressed?.()

        // Internal visibility fields never belong in the public response DTO.
        return visible.rows.map((report) => ({
            timestamp: report.timestamp,
            stationId: report.stationId,
            directionId: report.directionId,
            lineId: report.lineId,
            isPredicted: false,
        }))
    }

    async getReports({
        from,
        to,
        stationId,
        currentTime,
        viewer,
        mode = 'history',
    }: {
        from: DateTime
        to: DateTime
        stationId?: StationId
        currentTime: DateTime
        viewer?: ViewerContext
        mode?: 'live' | 'history'
    }): Promise<ReportSummary[]> {
        const result: ReportSummary[] = await this.getReportsWithExpiry({
            from,
            to,
            stationId,
            currentTime,
            viewer,
        })

        /*
         * History counts every real report in its range, including expired ones. An expired report
         * is still an observation that happened, not a gap to paper over with something invented.
         * This keeps populated historical windows from being backfilled just because they aged.
         *
         * The live map answers a different question: where might inspections be happening now?
         * Its prediction target counts only current sightings, so expired reports neither satisfy
         * that target nor exclude their stations from fallback predictions. The caller chooses
         * this policy explicitly; timestamps alone cannot tell us whether a view is live or history.
         */
        const quotaReports =
            mode === 'live' ? result.filter((report) => isLive(report, currentTime.toMillis())) : result
        const { reports: historicReports } = await this.gapFill({
            from,
            to,
            stationId,
            currentTime,
            viewer,
            quotaReports,
        })
        // Predicted reports stand in for missing data rather than describing an event that
        // ages, so they have no expiry — see the `ReportSummary` note.
        result.push(
            ...historicReports.map((report) => ({
                timestamp: report.timestamp,
                stationId: report.stationId,
                directionId: report.directionId,
                lineId: report.lineId,
                isPredicted: report.isPredicted,
                expiresAt: null,
            }))
        )

        return result
    }

    /**
     * Real reports in range, each stamped with when it stops being live.
     *
     * Expiry is computed once per request from the whole batch, so every viewer looking at this
     * station/timeframe right now agrees on it: one shared "now", one shared burst rate, one shared
     * view of which reports overtook which. A client deriving it from its own slice would compute a
     * different burst rate from a different set of reports.
     */
    private async getReportsWithExpiry({
        from,
        to,
        stationId,
        currentTime,
        viewer,
    }: {
        from: DateTime
        to: DateTime
        stationId?: StationId
        currentTime: DateTime
        viewer?: ViewerContext
    }): Promise<(RawReportSummary & { expiresAt: Date })[]> {
        const [realReports, lines] = await Promise.all([
            this.getRealReports({ from, to, stationId, viewer }),
            this.transitNetworkDataService.getLines(),
        ])
        return annotateReportExpiry(realReports, lines, currentTime.toMillis())
    }

    /**
     * Only the reports that are live right now — the set the map is showing.
     *
     * The risk model reads through here rather than through `getRealReports` so that risk and
     * markers cannot disagree: a report that has expired off the map paints no risk, which is what
     * makes "a coloured line with no marker on it" impossible by construction rather than by two
     * decay models happening to agree.
     */
    async getLiveReports({
        from,
        to,
        stationId,
        currentTime,
        viewer,
    }: {
        from: DateTime
        to: DateTime
        stationId?: StationId
        currentTime: DateTime
        viewer?: ViewerContext
    }): Promise<RawReportSummary[]> {
        const annotated = await this.getReportsWithExpiry({ from, to, stationId, currentTime, viewer })
        return annotated.filter((report) => isLive(report, currentTime.toMillis()))
    }

    // The predictions the live map shows next to `liveReports`, which the caller has already loaded.
    async getLiveMapPredictions({
        from,
        to,
        currentTime,
        viewer,
        liveReports,
    }: {
        from: DateTime
        to: DateTime
        currentTime: DateTime
        viewer?: ViewerContext
        liveReports: readonly { stationId: string }[]
    }): Promise<PredictedReport[]> {
        const { reports: predicted } = await this.gapFill({ from, to, currentTime, viewer, quotaReports: liveReports })
        return predicted
    }

    // Determines which stations the prediction algorithm may emit reports for.
    // When the query is scoped to a specific station, predictions are restricted to that station.
    // When the query is unscoped, any station that hasn't already reported is a candidate.
    private async resolveAllowedStationIds(
        stationId: StationId | undefined,
        reportedStationIds: ReadonlySet<StationId>
    ): Promise<ReadonlySet<StationId>> {
        if (stationId !== undefined) {
            return reportedStationIds.has(stationId) ? new Set() : new Set([stationId])
        }

        const allStations = await this.transitNetworkDataService.getStations()
        return new Set((Object.keys(allStations) as StationId[]).filter((id) => !reportedStationIds.has(id)))
    }

    private async gapFill({
        from,
        to,
        stationId,
        currentTime,
        viewer,
        quotaReports,
    }: {
        from: DateTime
        to: DateTime
        stationId?: StationId
        currentTime: DateTime
        viewer?: ViewerContext
        quotaReports: readonly { stationId: string }[]
    }): Promise<{ reports: PredictedReport[] }> {
        const predictedReportsThreshold = calculatePredictedReportsThreshold(currentTime)
        if (quotaReports.length >= predictedReportsThreshold) return { reports: [] }

        const numberOfReportsToFetch = predictedReportsThreshold - quotaReports.length
        const reportedStationIds = new Set(quotaReports.map((report) => report.stationId as StationId))
        if (stationId !== undefined && reportedStationIds.has(stationId)) {
            return { reports: [] }
        }

        // The allowed-station lookup may read the full station list and the historic
        // Candidate fetch reads recent reports; the two are independent, so issue
        // Them concurrently rather than as back-to-back D1 round-trips.
        const [allowedStationIds, candidates] = await Promise.all([
            this.resolveAllowedStationIds(stationId, reportedStationIds),
            this.loadPredictionCandidates(stationId, viewer),
        ])
        return {
            reports: this.predictReports(numberOfReportsToFetch, from, to, currentTime, allowedStationIds, candidates),
        }
    }

    // Latest visible reports, which `predictReports` scores per station.
    // Fetched separately so getReports can run it concurrently with resolveAllowedStationIds.
    private async loadPredictionCandidates(
        stationId?: StationId,
        viewer?: ViewerContext
    ): Promise<PredictionCandidate[]> {
        const rows = await this.db
            .select({
                stationId: reports.stationId,
                timestamp: reports.timestamp,
                directionId: reports.directionId,
                lineId: reports.lineId,
                trust: reports.trust,
                clientHash: reports.clientHash,
            })
            .from(reports)
            .where(stationId !== undefined ? eq(reports.stationId, stationId) : undefined)
            .orderBy(desc(reports.timestamp))
            .limit(1000)

        /*
         * Filtered by the same rule as the reports themselves. Prediction infers where inspectors
         * usually are from where they have recently been reported, so leaving suppressed traffic in
         * here would let it shape the map anyway — hidden from the list, then handed straight back
         * as a synthesised report. Nothing about the viewer applies to a historic sample, so this
         * asks only about trust.
         */
        const visible = selectVisibleReports(rows, { minStationTrust: viewer?.minStationTrust ?? 0 })
        return visible.rows.map((row) => ({
            stationId: row.stationId,
            timestamp: row.timestamp,
            lineId: row.lineId,
        }))
    }

    private predictReports(
        numberOfReportsToFetch: number,
        from: DateTime,
        to: DateTime,
        currentTime: DateTime,
        allowedStationIds: ReadonlySet<StationId>,
        candidateRows: Awaited<ReturnType<ReportsService['loadPredictionCandidates']>>
    ): PredictedReport[] {
        if (numberOfReportsToFetch <= 0) return []
        if (allowedStationIds.size === 0) return []

        // We only want predicted timestamps to appear old, so we constrain them to the first quarter of the requested range.
        // We limit to the first quarter to make it obvious to users that this data is historic/less reliable.
        const fromMillis = from.toMillis()
        const quarterRangeMillis = Math.max(0, to.toMillis() - fromMillis) / 4

        /*
         * A report counts less the older it is and the further its time of day is from the end of the requested
         * range. Times of day are compared on the city's clock, so a report from before a daylight saving switch
         * still lines up with the same local hour.
         */
        const zone = currentTime.zone
        const currentMillis = currentTime.toMillis()
        const rangeEnd = to.setZone(zone)
        const byStation = new Map<
            StationId,
            { score: number; latestMillis: number; lineWeights: Map<string, number> }
        >()
        for (const row of candidateRows) {
            const reportMillis = row.timestamp.getTime()
            const ageMillis = Math.max(0, currentMillis - reportMillis)
            const distanceHours = hoursBetweenTimesOfDay(rangeEnd, DateTime.fromJSDate(row.timestamp, { zone }))
            const weight =
                0.5 ** (ageMillis / PREDICTION_HALF_LIFE_MS) *
                Math.exp(-(distanceHours * distanceHours) / (2 * PREDICTION_TIME_OF_DAY_SIGMA_HOURS ** 2))

            let current = byStation.get(row.stationId)
            if (current === undefined) {
                current = { score: 0, latestMillis: reportMillis, lineWeights: new Map() }
                byStation.set(row.stationId, current)
            }
            current.score += weight
            if (reportMillis > current.latestMillis) current.latestMillis = reportMillis
            if (row.lineId !== null) {
                current.lineWeights.set(row.lineId, (current.lineWeights.get(row.lineId) ?? 0) + weight)
            }
        }

        const likelyLineId = (stationId: StationId): string | null => {
            let best: string | null = null
            let bestWeight = 0
            for (const [lineId, weight] of byStation.get(stationId)?.lineWeights ?? []) {
                if (weight > bestWeight || (weight === bestWeight && best !== null && lineId < best)) {
                    best = lineId
                    bestWeight = weight
                }
            }
            return best
        }

        const rankedStationIds = [...byStation.entries()]
            .sort((left, right) => {
                const scoreDiff = right[1].score - left[1].score
                if (scoreDiff !== 0) return scoreDiff
                const timeDiff = right[1].latestMillis - left[1].latestMillis
                if (timeDiff !== 0) return timeDiff
                if (left[0] < right[0]) return -1
                if (left[0] > right[0]) return 1
                return 0
            })
            .map(([stationId]) => stationId)

        const selectedStationIds = rankedStationIds
            .filter((stationId) => allowedStationIds.has(stationId))
            .slice(0, numberOfReportsToFetch)

        return selectedStationIds.map((stationId) => ({
            timestamp: new Date(Math.floor(fromMillis + Math.random() * quarterRangeMillis)),
            stationId,
            directionId: null,
            lineId: null,
            isPredicted: true,
            likelyLineId: likelyLineId(stationId),
        }))
    }

    async postProcessReport(reportData: RawReport): Promise<InsertReport> {
        // Independent reads — fetch concurrently instead of back-to-back round-trips.
        const [stations, lines] = await Promise.all([
            this.transitNetworkDataService.getStations(),
            this.transitNetworkDataService.getLines(),
        ])

        const now = DateTime.utc()

        assertKnownStationReference(stations, reportData, 'stationId')
        assertKnownStationReference(stations, reportData, 'directionId')

        const processed = await pipeAsync(
            reportData,
            clearStationReferenceIfNotOnLine(stations, 'stationId'),
            clearStationReferenceIfNotOnLine(stations, 'directionId'),
            assignLineIfSingleOption(stations),
            determineLineBasedOnStationAndDirection(stations),
            correctDirectionIfImplied(lines),
            clearDirectionIfStationAndDirectionAreTheSame,
            ifDirectionPresentWithoutLineClearDirection,
            async (currentReport) => {
                // Avoid guessing the station if we don't have a line
                // Otherwise the guess would be too broad and we would end up with a lot of false positives
                if (
                    currentReport.stationId !== undefined ||
                    currentReport.lineId === null ||
                    currentReport.lineId === undefined
                ) {
                    return currentReport
                }

                const candidateRows = await this.db
                    .select({ stationId: reports.stationId, timestamp: reports.timestamp })
                    .from(reports)
                    .where(eq(reports.lineId, currentReport.lineId))
                    .orderBy(desc(reports.timestamp))
                    .limit(1000)

                return guessStation(candidateRows)(now.hour, now.weekday)(currentReport)
            },
            clearStationReferenceIfNotOnLine(stations, 'stationId'),
            clearStationReferenceIfNotOnLine(stations, 'directionId')
        )

        if (processed.stationId === undefined) {
            throw new AppError({
                message: 'Could not infer station from the provided information',
                statusCode: 422,
                internalCode: 'VALIDATION_FAILED',
                description: `Input data: ${JSON.stringify(reportData)} Current report: ${JSON.stringify(processed)}`,
            })
        }

        return { ...processed, stationId: processed.stationId }
    }
}
