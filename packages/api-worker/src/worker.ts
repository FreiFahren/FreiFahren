/// <reference types="@cloudflare/workers-types" />
import {
    captureException,
    instrumentDurableObjectWithSentry,
    logger as sentryLogger,
    setTag,
    withSentry,
} from '@sentry/cloudflare'

import { Bindings, setErrorReporter, setScopeTagger } from './app-env'
import { setSentryLogSink } from '@freifahren/worker-kit/logger'
import { normalizeTransactionName } from './common/normalize-transaction-name'
import { sentryPrivacyOptions } from './common/sentry-privacy'
import { PushDelivery as PushDeliveryObject } from './modules/notifications/push-delivery'
import { PushTokens as PushTokensObject } from './modules/notifications/push-tokens'
import { ReportNotificationsEntrypoint as ReportNotifications } from './modules/notifications/report-notifications-entrypoint'
import { TelegramReportsEntrypoint } from './modules/reports/telegram-reports-entrypoint'
import { runNightlyJobs } from './scheduled'

import { app } from './index'

// Wired here, not in index.ts, so @sentry/cloudflare stays out of the test bundle.
// AsyncLocalStorage (set up by withSentry) keeps captures inside a request's waitUntil on its scope.
setErrorReporter((error, context) => captureException(error, context))

// Native Sentry logs preserve attributes as queryable fields; the console integration is not used because it serializes the second console argument into the message and would duplicate logs.
setSentryLogSink(sentryLogger)

// Same reason: let app-env tag the request scope (e.g. the resolved city) without importing the SDK.
setScopeTagger((key, value) => setTag(key, value))

// Every open app with notifications sends a presence heartbeat each minute, and crons run on a timer.
// Tracing those would mostly use up the Sentry quota; their errors and logs are still sent.
const tracesSampler = ({
    name,
    attributes,
    normalizedRequest,
}: {
    name: string
    attributes?: Record<string, unknown>
    normalizedRequest?: { url?: string }
}) => {
    if (attributes?.['sentry.op'] === 'faas.cron' || attributes?.['faas.trigger'] === 'timer') return 0
    let path = name
    if (typeof normalizedRequest?.url === 'string') {
        path = new URL(normalizedRequest.url, 'https://freifahren.invalid').pathname
    } else if (typeof attributes?.['url.path'] === 'string') {
        path = attributes['url.path']
    }
    if (path.endsWith('/notifications/presence') || name.endsWith('/notifications/presence')) return 0
    return 1.0
}

// Cloudflare Worker entry. The Hono app lives in index.ts so tests can run it without the Sentry SDK.
export default withSentry(
    (env: Bindings) => ({
        dsn: process.env.NODE_ENV === 'production' ? env.SENTRY_DSN : '',
        release: env.SENTRY_RELEASE,
        environment: env.NODE_ENV,
        enableLogs: true,
        tracesSampler,
        ...sentryPrivacyOptions,
        beforeSendTransaction: (transaction) => {
            const event = sentryPrivacyOptions.beforeSendTransaction(transaction)
            if (event.transaction === undefined) return event
            const normalized = normalizeTransactionName(event.transaction)
            if (normalized !== event.transaction) {
                event.transaction = normalized
                // Mark it as a known route so Sentry treats it as a parameterized pattern.
                if (event.transaction_info) event.transaction_info.source = 'route'
            }
            return event
        },
    }),
    {
        fetch: (request, env, ctx) => {
            if (
                env.REPORT_GATE_MODE === 'preview-open' &&
                env.PREVIEW_VERSION !== undefined &&
                new URL(request.url).pathname === '/preview-version.txt'
            ) {
                return new Response(env.PREVIEW_VERSION, { headers: { 'Cache-Control': 'no-store' } })
            }
            const rayId = request.headers.get('cf-ray')
            if (rayId !== null) setTag('cloudflare.ray_id', rayId)
            return app.fetch(request, env, ctx)
        },
        // Awaited rather than handed to waitUntil so withSentry sees a failure.
        scheduled: async (_controller, env) => {
            await runNightlyJobs(env)
        },
    } satisfies ExportedHandler<Bindings>
)

const entrypointSentryOptions = (env: Bindings) => ({
    dsn: process.env.NODE_ENV === 'production' ? env.SENTRY_DSN : '',
    release: env.SENTRY_RELEASE,
    environment: env.NODE_ENV,
    enableLogs: true,
    tracesSampler,
    ...sentryPrivacyOptions,
})

export const TrustedTelegramReportsEntrypoint = withSentry(entrypointSentryOptions, TelegramReportsEntrypoint)

export const ReportNotificationsEntrypoint = withSentry(entrypointSentryOptions, ReportNotifications)

export const PushDelivery = instrumentDurableObjectWithSentry(entrypointSentryOptions, PushDeliveryObject)

export const PushTokens = instrumentDurableObjectWithSentry(entrypointSentryOptions, PushTokensObject)
