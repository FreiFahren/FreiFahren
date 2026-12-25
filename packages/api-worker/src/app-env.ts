import type { D1Database, WorkerVersionMetadata } from '@cloudflare/workers-types'
import { CITY_SLUGS, type CityConfig, DEFAULT_CITY_SLUG, getCity } from '@freifahren/cities'
import type { SessionsService } from '@freifahren/contracts/auth'
import type { PublicReportGate, TrustedReportGate } from '@freifahren/contracts/report-gate'
import type { AcceptedReportNotification, ReportNotifications } from '@freifahren/contracts/report-notifications'
import { Context, Hono } from 'hono'

import { AppError } from './common/errors'
import { createLogger, type Logger, type LogLevel } from '@freifahren/worker-kit/logger'
import { createD1Db, DbConnection } from './db'
import { InsightsService } from './modules/insights'
import { createPushAnalytics } from './modules/notifications/push-analytics'
import { PushNotificationsService } from './modules/notifications/push-notifications-service'
import type { VapidKeys } from './modules/notifications/vapid'
import { ReportsService } from './modules/reports'
import { ReportSubmissionService } from './modules/reports/report-submission-service'
import { invalidateStationReportsCache } from './modules/reports/reports-cache-middleware'
import { RiskService } from './modules/risk'
import type { CacheCtx } from './modules/transit/reference-cache'
import { TransitNetworkDataService } from './modules/transit/transit-network-data-service'

export type Bindings = {
    CF_VERSION_METADATA?: WorkerVersionMetadata
    ADMIN_AUTH_DISABLED?: string
    // Cloudflare Access JWT validation for the private report-admin Worker.
    CF_ACCESS_TEAM_DOMAIN?: string
    CF_ACCESS_AUD?: string
    // Keep public report and insight responses out of edge cache while moderation can change quickly.
    PUBLIC_EDGE_CACHE_DISABLED?: string
    ADMIN_DATA_SNAPSHOT_AT?: string
    // Cloudflare D1 binding. Present on Workers and, in tests, provided by the Miniflare pool.
    DB?: D1Database
    DB_HAMBURG?: D1Database
    DB_LEIPZIG?: D1Database
    DB_MUNICH?: D1Database
    DB_COLOGNE?: D1Database
    DB_NUREMBERG?: D1Database
    DB_HANNOVER?: D1Database
    DB_DUESSELDORF?: D1Database
    DB_DRESDEN?: D1Database
    DB_KARLSRUHE?: D1Database
    DB_FRANKFURT?: D1Database
    DB_STUTTGART?: D1Database
    DB_POTSDAM?: D1Database
    // Account data, which belongs to no city, see db/users.
    USERS_DB?: D1Database
    TRUSTED_REPORT_GATE?: TrustedReportGate
    REPORT_GATE?: PublicReportGate
    REPORT_GATE_MODE?: 'preview-open'
    TELEGRAM_NOTIFICATIONS?: ReportNotifications
    // The private auth-worker. Without it (e.g. locally without its `wrangler dev`), signed-in routes answer 503.
    AUTH?: SessionsService
    CORS_ORIGINS?: string
    // This repo's Cloudflare account subdomain (e.g. `freifahren` for `*.freifahren.workers.dev`).
    // Scopes the frontend preview CORS allowance to our own account so another tenant can't claim
    // The `frontend-pr-<n>` name pattern and gain production API access. Unset => no previews.
    PREVIEW_WORKERS_SUBDOMAIN?: string
    PREVIEW_VERSION?: string
    NODE_ENV?: string
    SENTRY_DSN?: string
    // Git SHA injected at deploy via `wrangler deploy --var SENTRY_RELEASE:<sha>`; tags Sentry
    // Events with a release so issues can be resolved in the next release. Absent locally.
    SENTRY_RELEASE?: string
    LOG_LEVEL?: LogLevel
    STRIPE_WEBHOOK_SECRET?: string
    POSTHOG_API_KEY?: string
    POSTHOG_HOST?: string
    // Identify this server to the browsers' push services. Without both, push notifications are off.
    VAPID_PUBLIC_KEY?: string
    VAPID_PRIVATE_KEY?: string
    // Announces reports to a city's push subscribers, see push-delivery.ts.
    PUSH_DELIVERY?: { getByName(city: string): { accept(input: AcceptedReportNotification): Promise<void> } }
    // Signs the tokens for the push services, see push-tokens.ts.
    PUSH_TOKENS?: { getByName(name: string): { authorization(pushService: string): Promise<string> } }
    // Per IP address. Absent in tests and previews.
    PUSH_SUBSCRIPTION_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> }
}

export const pushKeys = ({
    VAPID_PUBLIC_KEY: publicKey = '',
    VAPID_PRIVATE_KEY: privateKey = '',
}: Bindings): VapidKeys | undefined => (publicKey === '' || privateKey === '' ? undefined : { publicKey, privateKey })

export const pushConfigured = (env: Bindings): boolean => pushKeys(env) !== undefined

export type AppConfig = {
    nodeEnv: string
    corsOrigins: string[]
    // See PREVIEW_WORKERS_SUBDOMAIN on Bindings. Undefined disables preview-origin CORS entirely.
    previewWorkersSubdomain?: string
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Frontend previews are deployed as `frontend-pr-<n>.<our-subdomain>.workers.dev`. Pinning the
// Subdomain (rather than accepting any `*.workers.dev` tenant) keeps a Worker in someone else's
// Cloudflare account from claiming the same name pattern and being granted production API CORS.
const buildPreviewOriginPattern = (subdomain: string) =>
    new RegExp(`^https:\\/\\/(?:frontend-pr-\\d+|pr-\\d+-frontend)\\.${escapeRegExp(subdomain)}\\.workers\\.dev$`)

const PRIVATE_HTTP_ORIGIN =
    /^http:\/\/(?:localhost|127\.0\.0\.1|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(?::\d+)?$/

export const isAllowedCorsOrigin = (origin: string, config: AppConfig) => {
    if (config.corsOrigins.includes(origin) || PRIVATE_HTTP_ORIGIN.test(origin)) {
        return true
    }
    const { previewWorkersSubdomain } = config
    return previewWorkersSubdomain !== undefined && buildPreviewOriginPattern(previewWorkersSubdomain).test(origin)
}

export const corsAllowOrigin = (
    origin: string,
    method: string,
    accessControlRequestMethod: string | undefined,
    config: AppConfig
): string | null => {
    const effectiveMethod = method === 'OPTIONS' ? (accessControlRequestMethod ?? 'GET') : method
    if (effectiveMethod === 'GET' || effectiveMethod === 'HEAD') {
        return '*'
    }
    return isAllowedCorsOrigin(origin, config) ? origin : null
}

export type Services = {
    reportsService: ReportsService
    insightsService: InsightsService
    riskService: RiskService
    transitNetworkDataService: TransitNetworkDataService
}

export type Env = {
    Bindings: Bindings
    Variables: Services & {
        reportSubmissionService: ReportSubmissionService
        pushNotificationsService: PushNotificationsService
        logger: Logger
        config: AppConfig
        // This request's city database.
        db: DbConnection
        /*
         * Set when a reports response covers a station that fell below the trust threshold. Such a
         * response depends on who asked — including when it is empty — and the edge keys by URL,
         * so storing it would serve one client's answer to another.
         */
        reportsUncacheable?: boolean
        // The city resolved for this request (from `?city=`), the single source for
        // Which DB the request talks to and how downstream code scopes per-city work.
        city: CityConfig
    }
}

export const resolveConfig = (env: Bindings): AppConfig => {
    const corsOrigins = (env.CORS_ORIGINS ?? '')
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin !== '')

    if (corsOrigins.length === 0) {
        throw new Error('CORS_ORIGINS must be set to a comma-separated list of allowed origins')
    }

    // Default to development so verbose error descriptions are hidden only when production is
    // Set explicitly.
    return {
        nodeEnv: env.NODE_ENV ?? 'development',
        corsOrigins,
        previewWorkersSubdomain: env.PREVIEW_WORKERS_SUBDOMAIN,
    }
}

// Injected by worker.ts so @sentry/cloudflare stays out of index.ts and the test bundle.
export type ErrorReporter = (
    error: unknown,
    context?: { tags?: Record<string, string>; extra?: Record<string, unknown> }
) => void

let errorReporter: ErrorReporter = () => undefined

export const setErrorReporter = (reporter: ErrorReporter) => {
    errorReporter = reporter
}

export const reportError: ErrorReporter = (error, context) => errorReporter(error, context)

// Injected by worker.ts to set a tag on the current Sentry request scope (via
// @sentry/cloudflare's AsyncLocalStorage scope). Injected — like reportError above —
// So the SDK stays out of index.ts and the test bundle. No-op until injected.
type ScopeTagger = (key: string, value: string) => void

let scopeTagger: ScopeTagger = () => undefined

export const setScopeTagger = (tagger: ScopeTagger) => {
    scopeTagger = tagger
}

export const resolveCityBySlug = (requested: string): CityConfig => {
    const city = getCity(requested)
    if (city === undefined) {
        throw new AppError({
            message: `Unknown city "${requested}"`,
            statusCode: 400,
            internalCode: 'UNKNOWN_CITY',
            description: `Supported cities: ${CITY_SLUGS.join(', ')}`,
        })
    }
    return city
}

// Looks up a city's D1 binding by name on the Worker env. Dynamic by design.
// Each city can use its isolated database.
const cityDbBinding = (env: Bindings, dbBinding: string): D1Database | undefined =>
    (env as unknown as Record<string, D1Database | undefined>)[dbBinding]

export const createCityDatabase = (env: Bindings, city: CityConfig): DbConnection => {
    const binding = cityDbBinding(env, city.dbBinding)
    if (binding === undefined) {
        throw new AppError({ message: 'City database unavailable', statusCode: 503 })
    }
    return createD1Db(binding)
}

export const createCityServices = (
    db: DbConnection,
    city: CityConfig,
    ctx: CacheCtx,
    version?: string,
    sharedCachesDisabled = false
): Services => {
    // Cache API entries outlive deploys, while preview deploys can replace the underlying transit seed.
    const cacheCtx: CacheCtx = ctx ? { version, waitUntil: (promise) => ctx.waitUntil(promise) } : undefined
    const transitNetworkDataService = new TransitNetworkDataService(db, city.slug, cacheCtx)
    // Shared only inside a Worker request (tests and the seed CLI have no ctx) and while shared caches are on.
    const predictionSampleKey = ctx !== undefined && !sharedCachesDisabled ? city.slug : undefined
    const reportsService = new ReportsService(
        db,
        transitNetworkDataService,
        city.reporting.predictionWeekendMultiplier,
        predictionSampleKey
    )
    return {
        transitNetworkDataService,
        reportsService,
        insightsService: new InsightsService(db, transitNetworkDataService, city.timezone, city.slug, cacheCtx),
        riskService: new RiskService(reportsService, transitNetworkDataService),
    }
}

export const createPushNotificationsService = (
    env: Bindings,
    db: DbConnection,
    transitNetworkDataService: TransitNetworkDataService,
    logger: Logger,
    city: CityConfig
): PushNotificationsService => {
    return new PushNotificationsService({
        db,
        transitNetworkDataService,
        logger,
        publicKey: pushKeys(env)?.publicKey,
        authorize: async (pushService) => {
            if (env.PUSH_TOKENS === undefined) throw new Error('PUSH_TOKENS binding is unavailable')
            return env.PUSH_TOKENS.getByName('all').authorization(pushService)
        },
        capture: createPushAnalytics({
            apiKey: env.POSTHOG_API_KEY,
            host: env.POSTHOG_HOST,
            city: city.slug,
            logger,
        }),
        city,
    })
}

// Keeps work alive after the response. Without an execution context (tests) it just runs.
export const runInBackground = (c: Context<Env>, work: Promise<unknown>) => {
    try {
        c.executionCtx.waitUntil(work)
    } catch {
        void work
    }
}

const applyServices = (c: Context<Env>, db: DbConnection, config: AppConfig) => {
    // The executionCtx powers the cache write in cachedReference (waitUntil). It throws off
    // Workers (tests, seed CLI), where the cache is absent anyway, so fall back to undefined.
    let cacheCtx: CacheCtx
    try {
        cacheCtx = c.executionCtx
    } catch {
        cacheCtx = undefined
    }

    const services = createCityServices(
        db,
        c.get('city'),
        cacheCtx,
        c.env.CF_VERSION_METADATA?.id,
        c.env.PUBLIC_EDGE_CACHE_DISABLED === 'true'
    )
    c.set('config', config)
    c.set('reportsService', services.reportsService)
    c.set(
        'reportSubmissionService',
        new ReportSubmissionService({
            city: c.get('city'),
            reportsService: services.reportsService,
            logger: c.get('logger'),
            invalidate: (stationId) =>
                invalidateStationReportsCache(c.req.url, c.req.header('Origin') ?? null, c.get('city').slug, stationId),
        })
    )
    c.set(
        'pushNotificationsService',
        createPushNotificationsService(c.env, db, services.transitNetworkDataService, c.get('logger'), c.get('city'))
    )
    c.set('insightsService', services.insightsService)
    c.set('riskService', services.riskService)
    c.set('transitNetworkDataService', services.transitNetworkDataService)
}

export const registerContext = (app: Hono<Env>) => {
    app.use('*', async (c, next) => {
        // Set the logger first so the error handler can log even if resolveConfig below throws.
        c.set('logger', createLogger(c.env.LOG_LEVEL ?? 'info'))

        const config = resolveConfig(c.env)

        const pathname = new URL(c.req.url).pathname
        if (pathname.startsWith('/webhooks/') || pathname.startsWith('/admin/')) {
            c.set('config', config)
            await next()
            return
        }

        // Resolve the city first: it decides which DB this request talks to, and every
        // Downstream query goes through the services built from that one binding below.
        const city = resolveCityBySlug(c.req.query('city') ?? DEFAULT_CITY_SLUG)
        c.set('city', city)
        // Tag the Sentry request scope so every event/transaction is filterable by city.
        scopeTagger('city', city.slug)

        // The city's D1 binding is the connection — no per-request lifecycle to manage. It is
        // Present on Workers and provided by the Miniflare pool in tests; the seed CLI reaches the
        // Same D1 through getPlatformProxy rather than this request path.
        const db = createCityDatabase(c.env, city)
        c.set('db', db)
        applyServices(c, db, config)

        await next()
    })
}
