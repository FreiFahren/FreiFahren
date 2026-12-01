import { DateTime } from 'luxon'

import { AppError } from '../../common/errors'
import type { ReportsService, ViewerContext } from '../reports/reports-service'
import type { TransitNetworkDataService } from '../transit/transit-network-data-service'

import { predictSegmentRisk, riskToColor, type RiskModelReport, type RiskModelSegment } from './risk-model'

// Scaled down so historical risk paints at most yellow, below any live risk.
const HISTORICAL_RISK_WEIGHT = 0.35

type SegmentRiskEntry = { color: string; risk: number; historical?: true }

type RiskData = {
    segments_risk: Record<string, SegmentRiskEntry>
}

const mergeHistoricalRisk = (
    segments: RiskModelSegment[],
    live: Record<string, { color: string; risk: number }>,
    predicted: Record<string, { color: string; risk: number }>
): Record<string, SegmentRiskEntry> => {
    const merged: Record<string, SegmentRiskEntry> = {}
    for (const segment of segments) {
        if (segment.sid in live && live[segment.sid].risk > 0.2) {
            merged[segment.sid] = live[segment.sid]
            continue
        }
        if (!(segment.sid in predicted)) continue
        const risk = Math.round(predicted[segment.sid].risk * HISTORICAL_RISK_WEIGHT * 1000) / 1000
        if (risk > 0.2) merged[segment.sid] = { color: riskToColor(risk), risk, historical: true }
    }
    return merged
}

export class RiskService {
    constructor(
        private reportsService: ReportsService,
        private transitNetworkDataService: TransitNetworkDataService
    ) {}

    /*
     * The model runs in-process in a few milliseconds, so each request recomputes
     * from the latest reports instead of being served from a cache. This keeps the
     * output always fresh and removes the need to invalidate on new reports.
     */
    async getRisk({
        now = DateTime.utc(),
        viewer,
        historical = false,
        timezone,
    }: {
        now?: DateTime
        viewer?: ViewerContext
        historical?: boolean
        timezone?: string
    } = {}): Promise<RiskData> {
        const oneHourAgo = now.minus({ hours: 1 })
        const predictionClock = timezone === undefined ? now : now.setZone(timezone)

        /*
         * Live reports only, the same set the map draws markers for. Risk spreads a report's weight
         * several segments along its line, so feeding it reports that have already expired off the
         * map is what paints a red line with no marker anywhere near it. The model still applies
         * its own temporal decay on top; expiry only decides which reports it gets to see at all.
         */
        const liveReportsRequest = this.reportsService.getLiveReports({
            from: oneHourAgo,
            to: now,
            currentTime: now,
            viewer,
        })
        const [segmentCollection, liveReports, stations, lines, predictions] = await Promise.all([
            this.transitNetworkDataService.getSegments(),
            liveReportsRequest,
            this.transitNetworkDataService.getStations(),
            this.transitNetworkDataService.getLines(),
            historical
                ? liveReportsRequest.then((live) =>
                      this.reportsService.getLiveMapPredictions({
                          from: oneHourAgo,
                          to: now,
                          currentTime: predictionClock,
                          viewer,
                          liveReports: live,
                      })
                  )
                : null,
        ])

        const circularLineIds = new Set(lines.filter((line) => line.isCircular).map((line) => line.id))

        const segments: RiskModelSegment[] = segmentCollection.features.map((feature) => ({
            sid: String(feature.properties.id),
            lineId: feature.properties.line,
            fromStationId: feature.properties.from,
            toStationId: feature.properties.to,
        }))

        const reports: RiskModelReport[] = liveReports.flatMap((r) => {
            const lines = r.lineId !== null ? [r.lineId] : stations[r.stationId].lines
            if (lines.length === 0) return []
            return [
                {
                    stationId: r.stationId,
                    lines,
                    directionId: r.directionId,
                    timestamp: r.timestamp,
                },
            ]
        })

        try {
            const at = now.toJSDate()
            const liveSegments = predictSegmentRisk(segments, reports, at, circularLineIds)
            if (!historical || predictions === null) return { segments_risk: liveSegments }

            const predictedReports: RiskModelReport[] = []
            for (const report of predictions) {
                /*
                 * A station with no line in its reports paints each of its lines on its own. Scored as one
                 * report on all lines, the model would split it so thinly that a hub paints nothing.
                 */
                const predictedLines =
                    report.likelyLineId !== null ? [report.likelyLineId] : stations[report.stationId].lines
                /*
                 * A predicted report stands for a pattern, not a sighting that ages, so it is scored as
                 * if reported now. Its own timestamp sits up to an hour back and would decay it away.
                 */
                for (const lineId of predictedLines) {
                    predictedReports.push({
                        stationId: report.stationId,
                        lines: [lineId],
                        directionId: null,
                        timestamp: at,
                    })
                }
            }

            const predictedSegments = predictSegmentRisk(segments, predictedReports, at, circularLineIds)
            return { segments_risk: mergeHistoricalRisk(segments, liveSegments, predictedSegments) }
        } catch (error) {
            throw new AppError({
                message: 'Risk model failed',
                statusCode: 500,
                internalCode: 'RISK_MODEL_FAILED',
                description: error instanceof Error ? error.message : String(error),
            })
        }
    }
}
