import type { CloudflareOptions } from '@sentry/cloudflare'

type ErrorEvent = Parameters<NonNullable<CloudflareOptions['beforeSend']>>[0]
type TransactionEvent = Parameters<NonNullable<CloudflareOptions['beforeSendTransaction']>>[0]
type Log = Parameters<NonNullable<CloudflareOptions['beforeSendLog']>>[0]

// A push address identifies a device. It is deleted when notifications are turned off, so it must not
// live on in Sentry, which records the URL of every request this worker makes. Same hosts as
// PUSH_SERVICE_HOSTS in the push notifications contract.
const PUSH_ADDRESS =
    /(https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com))[/?#][^\s"'<>\\]*/gi

// Drizzle puts the values of a failed query into the error message.
const QUERY_VALUES = /(Failed query: [\s\S]*?\nparams: )[\s\S]*?(?=\n\s+at |$)/g

const redactText = (text: string): string =>
    text.replace(QUERY_VALUES, '$1[removed]').replace(PUSH_ADDRESS, '$1/[removed]')

const isPlainObject = (value: object): value is Record<string, unknown> => {
    const prototype: unknown = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

const redact = <T>(value: T): T => {
    if (typeof value === 'string') return redactText(value) as T
    if (value instanceof Error) {
        const { name, message, stack } = value
        return redact({ name, message, stack }) as T
    }
    if (Array.isArray(value)) return value.map(redact) as T
    if (typeof value !== 'object' || value === null || !isPlainObject(value)) return value
    // The values of a failed query, as a property of Drizzle's error.
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, key === 'params' ? '[removed]' : redact(item)])
    ) as T
}

const redactEvent = <T extends ErrorEvent | TransactionEvent>(event: T): T => {
    // Only used inside the SDK, and never sent.
    const { sdkProcessingMetadata, ...sent } = event
    const redacted = redact(sent)
    // The body holds the address together with the device's keys.
    if (redacted.request?.url?.includes('/notifications/') === true) delete redacted.request.data
    return { ...redacted, sdkProcessingMetadata } as T
}

export const sentryPrivacyOptions = {
    beforeSend: (event: ErrorEvent) => redactEvent(event),
    beforeSendTransaction: (event: TransactionEvent) => redactEvent(event),
    beforeSendLog: (log: Log) => ({ ...log, message: redact(log.message), attributes: redact(log.attributes) }),
} satisfies Partial<CloudflareOptions>
