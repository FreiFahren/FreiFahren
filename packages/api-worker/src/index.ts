import { Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import { etag, RETAINED_304_HEADERS } from 'hono/etag'
import { requestId } from 'hono/request-id'

import { corsAllowOrigin, Env, registerContext } from './app-env'
import { handleError } from './common/error-handler'
import { registerVersionedRoutes } from './common/router'
import { ADMIN_API_PATH } from '@freifahren/contracts/admin'
import { adminRoutes } from './modules/admin/admin-routes'
import { getAnnouncementById, getAnnouncements } from './modules/announcements'
import {
    announcementsCacheMiddleware,
    VERSIONED_ANNOUNCEMENTS_PATH,
} from './modules/announcements/announcements-cache-middleware'
import { getConfig } from './modules/config'
import { getLineInsights, getLinesInsights, getReportSummary, getStationInsights } from './modules/insights'
import {
    insightsCacheMiddleware,
    VERSIONED_INSIGHTS_CACHEABLE_PATHS,
} from './modules/insights/insights-cache-middleware'
import {
    deletePushSubscription,
    getPushPublicKey,
    postPushPresence,
    postPushSubscription,
    postTestNotification,
} from './modules/notifications/notifications-routes'
import {
    deleteUserPreferences,
    getUserPreferences,
    patchUserPreferences,
} from './modules/preferences/user-preferences-routes'
import { TURNSTILE_TOKEN_HEADER } from './modules/report-gate'
import { getReports, getReportsByStation, postReport } from './modules/reports/'
import { reportsCacheMiddleware, VERSIONED_REPORTS_CACHEABLE_PATHS } from './modules/reports/reports-cache-middleware'
import { getRisk } from './modules/risk/risk-routes'
import { postStripeWebhook } from './modules/stripe/stripe-webhook'
import {
    transitCacheMiddleware,
    VERSIONED_TRANSIT_CACHEABLE_PATHS,
    VERSIONED_TRANSIT_PATH,
} from './modules/transit/transit-cache-middleware'
import { getDistance, getLines, getSegments, getStations } from './modules/transit/transit-routes'

export const createApp = () => {
    const app = new Hono<Env>()

    app.use(requestId())

    registerContext(app)

    // Request summary log.
    app.use('*', async (c, next) => {
        const start = Date.now()
        await next()
        c.get('logger').info(
            {
                method: c.req.method,
                path: new URL(c.req.url).pathname,
                status: c.res.status,
                ms: Date.now() - start,
            },
            'request'
        )
    })

    app.use(
        '*',
        cors({
            origin: (origin, c) => {
                const config = (c as Context<Env>).get('config')
                return corsAllowOrigin(origin, c.req.method, c.req.header('Access-Control-Request-Method'), config)
            },
            /*
             * Every header the client attaches to a report has to be listed here, or the browser
             * fails the preflight and the POST is never sent at all — the API sees nothing, and
             * React Query swallows the resulting network error, so the failure is invisible on both
             * sides. TURNSTILE_TOKEN_HEADER is the one that carries the challenge token.
             */
            allowHeaders: [
                'Accept',
                'Content-Type',
                'If-Modified-Since',
                'If-None-Match',
                'ff-platform',
                TURNSTILE_TOKEN_HEADER,
                // Sessions are bearer tokens, not cookies, so the public `*` origin still works.
                'Authorization',
            ],
            allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
            exposeHeaders: ['ETag', 'Last-Modified', 'Retry-After'],
        })
    )
    // Workers Cache stores these cacheable responses before invoking this handler.
    for (const path of VERSIONED_TRANSIT_CACHEABLE_PATHS) {
        app.use(path, transitCacheMiddleware)
    }
    for (const path of VERSIONED_INSIGHTS_CACHEABLE_PATHS) {
        app.use(path, insightsCacheMiddleware)
    }
    for (const path of VERSIONED_REPORTS_CACHEABLE_PATHS) {
        app.use(path, reportsCacheMiddleware)
    }
    app.use(VERSIONED_ANNOUNCEMENTS_PATH, announcementsCacheMiddleware)
    app.use('*', async (c, next) => {
        await next()
        c.header('Cache-Control', 'no-store')
    })
    const corsSafeEtag = etag({
        retainedHeaders: [
            ...RETAINED_304_HEADERS,
            'access-control-allow-origin',
            'access-control-allow-credentials',
            'access-control-expose-headers',
        ],
    })
    app.use(VERSIONED_TRANSIT_PATH, corsSafeEtag)
    app.use(VERSIONED_ANNOUNCEMENTS_PATH, corsSafeEtag)

    app.onError(handleError)

    app.post('/webhooks/stripe', postStripeWebhook)
    app.route(ADMIN_API_PATH, adminRoutes)

    registerVersionedRoutes(app, 'reports', 'v0', {
        v0: [getReports, postReport, getReportsByStation],
    })
    registerVersionedRoutes(app, 'transit', 'v0', {
        v0: [getStations, getLines, getSegments, getDistance],
    })
    registerVersionedRoutes(app, 'risk', 'v0', {
        v0: [getRisk],
    })
    registerVersionedRoutes(app, 'insights', 'v0', {
        v0: [getStationInsights, getLinesInsights, getLineInsights, getReportSummary],
    })
    registerVersionedRoutes(app, 'announcements', 'v0', {
        v0: [getAnnouncements, getAnnouncementById],
    })
    registerVersionedRoutes(app, 'notifications', 'v0', {
        v0: [getPushPublicKey, postPushSubscription, deletePushSubscription, postPushPresence, postTestNotification],
    })
    registerVersionedRoutes(app, 'preferences', 'v0', {
        v0: [getUserPreferences, patchUserPreferences, deleteUserPreferences],
    })
    // Deliberately absent from the Workers Cache middlewares above — see config-routes.
    registerVersionedRoutes(app, 'config', 'v0', {
        v0: [getConfig],
    })

    return app
}

export const app = createApp()
