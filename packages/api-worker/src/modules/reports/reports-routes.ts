import { isNil } from 'lodash'
import { DateTime } from 'luxon'
import { z } from 'zod'

import { Env } from '../../app-env'
import { AppError } from '../../common/errors'
import { defineRoute } from '../../common/router'
import { insertReportDbSchema } from '../../db'
import { submitToReportGate } from '../report-gate'

import { getDefaultReportsRange, MAX_REPORTS_AGE_MS, MAX_REPORTS_TIMEFRAME } from './constants'
import { resolveViewer } from './viewer'

const reportsQuerySchema = z
    .object({
        mode: z.enum(['live', 'history']).default('history'),
        from: z.iso
            .datetime()
            .transform((str) => DateTime.fromISO(str))
            .optional(),
        to: z.iso
            .datetime()
            .transform((str) => DateTime.fromISO(str))
            .optional(),
    })
    .refine(({ mode, to, from }) => {
        // Live requests use the server clock; accepting a client range would make the intent ambiguous.
        if (mode === 'live') return isNil(from) && isNil(to)
        if (isNil(to) && isNil(from)) return true
        if (isNil(to) || isNil(from)) return false

        if (!from.isValid || !to.isValid) return false

        const range = to.diff(from)

        return range.toMillis() > 0 && range.as('days') <= MAX_REPORTS_TIMEFRAME
    })

// Refused rather than clamped, so no caller mistakes a shortened window for the one it asked for.
const resolveReportsRange = ({ from, to }: z.infer<typeof reportsQuerySchema>, now: DateTime) => {
    if (!from || !to) return getDefaultReportsRange(now)

    if (now.toMillis() - from.toMillis() > MAX_REPORTS_AGE_MS) {
        throw new AppError({
            message: 'Reports this old are not available',
            statusCode: 403,
            internalCode: 'REPORT_HISTORY_TOO_OLD',
            logLevel: 'debug',
        })
    }
    return { from, to }
}

export const getReports = defineRoute<Env>()({
    method: 'get',
    path: '/',
    schemas: {
        query: reportsQuerySchema,
    },
    handler: async (c) => {
        const reportsService = c.get('reportsService')
        const query = c.req.valid('query')
        const now = DateTime.now().setZone(c.get('city').timezone)

        c.header('Cache-Control', 'no-store')

        const range = resolveReportsRange(query, now)
        return c.json(
            await reportsService.getReports({
                ...range,
                mode: query.mode,
                currentTime: now,
                viewer: await resolveViewer(c),
            })
        )
    },
})

export const getReportsByStation = defineRoute<Env>()({
    method: 'get',
    path: '/:stationId',
    schemas: {
        param: z.object({
            stationId: z.string().min(1),
        }),
        query: reportsQuerySchema,
    },
    handler: async (c) => {
        const reportsService = c.get('reportsService')

        const query = c.req.valid('query')
        const { stationId } = c.req.valid('param')
        const now = DateTime.now().setZone(c.get('city').timezone)
        const range = resolveReportsRange(query, now)

        return c.json(
            await reportsService.getReports({
                ...range,
                mode: query.mode,
                stationId,
                currentTime: now,
                viewer: await resolveViewer(c),
            })
        )
    },
})

// API input schema:
// - Allows missing stationId so normalization can infer it
// - Defaults public submissions to web_app; Telegram uses private RPC
// - Requires at least one of stationId, lineId, or directionId
const submitReportRequestSchema = insertReportDbSchema
    .extend({
        source: z.enum(['mini_app', 'web_app', 'mobile_app']).default('web_app'),
        stationId: insertReportDbSchema.shape.stationId.optional(),
        attemptId: z.uuid().optional().catch(undefined),
    })
    .superRefine((data, ctx) => {
        if (data.stationId === undefined && data.lineId === undefined && data.directionId === undefined) {
            ctx.addIssue({
                code: 'custom',
                message: 'At least one of stationId, lineId, or directionId must be provided',
                path: [],
            })
        }
    })

export const postReport = defineRoute<Env>()({
    method: 'post',
    path: '/',
    schemas: {
        json: submitReportRequestSchema,
    },
    handler: async (c) => {
        const { attemptId, ...input } = c.req.valid('json')
        const report = await c
            .get('reportSubmissionService')
            .submitPublicReport(input, (normalized) => submitToReportGate(c, normalized, attemptId))

        return c.json(report)
    },
})
