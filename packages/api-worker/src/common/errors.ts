import type { LogLevel } from '@freifahren/worker-kit/logger'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

export const INTERNAL_CODES = [
    'UNKNOWN_ERROR',
    'VALIDATION_FAILED',
    'RISK_MODEL_FAILED',
    'STATION_NOT_FOUND',
    'LINE_NOT_FOUND',
    'ANNOUNCEMENT_NOT_FOUND',
    'NO_PATH_FOUND',
    'UNKNOWN_CITY',
    'REPORTING_DISABLED',
    'TURNSTILE_FAILED',
    'REPORT_GATE_UNAVAILABLE',
    'REPORT_READ_UNAVAILABLE',
    'REPORT_HISTORY_TOO_OLD',
    'ADMIN_UNAUTHORIZED',
    'ADMIN_UNAVAILABLE',
    'ADMIN_RANGE_TOO_LARGE',
    'UNAUTHENTICATED',
    'AUTH_UNAVAILABLE',
    'PUSH_UNAVAILABLE',
    'PUSH_DELIVERY_FAILED',
    'PREFERENCES_UNAVAILABLE',
] as const

export type InternalCode = (typeof INTERNAL_CODES)[number]

const internalCodes = new Set<string>(INTERNAL_CODES)

export const normalizeInternalCode = (value: unknown): InternalCode =>
    typeof value === 'string' && internalCodes.has(value) ? (value as InternalCode) : 'UNKNOWN_ERROR'
export interface AppErrorDetails {
    internal_code: InternalCode
    description?: string
}

export interface AppErrorOptions {
    message: string
    statusCode?: ContentfulStatusCode
    internalCode?: InternalCode
    description?: string
    // For refusals served by design, which a client can repeat thousands of times a day.
    logLevel?: LogLevel
}

/**
 * Use AppError at service or route boundaries when an error should become a
 * controlled API response with a stable HTTP status and internal code.
 *
 * Lower-level code should prefer regular typed domain errors, such as
 * NoPathFoundError or StationNotFoundError, and let the service layer translate
 * them into AppError when crossing into API-facing behavior.
 */
export class AppError extends Error {
    public readonly statusCode: ContentfulStatusCode
    public readonly internalCode: InternalCode
    public readonly description?: string
    public readonly logLevel: LogLevel

    constructor({
        message,
        statusCode = 500,
        internalCode = 'UNKNOWN_ERROR',
        description,
        logLevel = 'error',
    }: AppErrorOptions) {
        super(message)
        this.name = 'AppError'
        this.statusCode = statusCode
        this.internalCode = internalCode
        this.description = description
        this.logLevel = logLevel
    }
}

export class ReportReadUnavailable extends AppError {
    constructor(cause: Error) {
        super({ message: 'Reports temporarily unavailable', statusCode: 503, internalCode: 'REPORT_READ_UNAVAILABLE' })
        this.cause = cause
    }
}

export class NoPathFoundError extends Error {
    constructor(
        public readonly from: string,
        public readonly to: string
    ) {
        super('No path found between stations')
        this.name = 'NoPathFoundError'
    }
}

export class StationNotFoundError extends Error {
    constructor(public readonly stationId: string) {
        super('Station not found')
        this.name = 'StationNotFoundError'
    }
}
