import type { Env } from './types'
import {
    consoleLoggingIntegration,
    captureException,
    type Breadcrumb,
    type CloudflareOptions,
} from '@sentry/cloudflare'

const TELEGRAM_BOT_API_TOKEN = /(https:\/\/api\.telegram\.org\/bot)[^/\s?#]+/gi

const redactTelegramBotApiUrl = (value: string): string => value.replace(TELEGRAM_BOT_API_TOKEN, '$1[REDACTED]')

type SentrySpan = Parameters<NonNullable<CloudflareOptions['beforeSendSpan']>>[0]

export function redactTelegramBotTokenFromBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
    const message = breadcrumb.message === undefined ? undefined : redactTelegramBotApiUrl(breadcrumb.message)
    const url = breadcrumb.data?.url
    const redactedUrl = typeof url === 'string' ? redactTelegramBotApiUrl(url) : url

    if (message === breadcrumb.message && redactedUrl === url) return breadcrumb

    return {
        ...breadcrumb,
        ...(message === undefined ? {} : { message }),
        ...(redactedUrl === url ? {} : { data: { ...breadcrumb.data, url: redactedUrl } }),
    }
}

export function redactTelegramBotTokenFromSpan(span: SentrySpan): SentrySpan {
    const description = span.description === undefined ? undefined : redactTelegramBotApiUrl(span.description)
    let data = span.data

    for (const [key, value] of Object.entries(span.data)) {
        if (typeof value !== 'string') continue
        const redactedValue = redactTelegramBotApiUrl(value)
        if (redactedValue === value) continue
        if (data === span.data) data = { ...span.data }
        data[key] = redactedValue
    }

    if (description === span.description && data === span.data) return span

    return {
        ...span,
        ...(description === undefined ? {} : { description }),
        data,
    }
}

// Call within an instrumented handler so captureException has the request's Sentry scope.
export function reportError(message: string, err: unknown, extra?: Record<string, unknown>): void {
    captureException(err, { extra: { message, ...extra } })
    console.error(message, {
        error: err instanceof Error ? (err.stack ?? err.message) : String(err),
        ...extra,
    })
}

export const sentryOptions = (env: Pick<Env, 'SENTRY_DSN' | 'SENTRY_RELEASE' | 'NODE_ENV'>): CloudflareOptions => ({
    dsn: process.env.NODE_ENV === 'production' ? env.SENTRY_DSN : '',
    release: env.SENTRY_RELEASE,
    environment: env.NODE_ENV,
    enableLogs: true,
    integrations: [consoleLoggingIntegration({ levels: ['info', 'warn', 'error'] })],
    tracesSampleRate: 1.0,
    beforeBreadcrumb: redactTelegramBotTokenFromBreadcrumb,
    beforeSendSpan: redactTelegramBotTokenFromSpan,
})
