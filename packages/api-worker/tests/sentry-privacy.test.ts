import { DrizzleQueryError } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { sentryPrivacyOptions } from '../src/common/sentry-privacy'

type ErrorEvent = Parameters<typeof sentryPrivacyOptions.beforeSend>[0]
type TransactionEvent = Parameters<typeof sentryPrivacyOptions.beforeSendTransaction>[0]
type Log = Parameters<typeof sentryPrivacyOptions.beforeSendLog>[0]

const SECRET = 'device-secret'
const queryError = () =>
    new DrizzleQueryError(
        'delete from "push_subscriptions" where "endpoint" = ?',
        [`https://fcm.googleapis.com/fcm/send/${SECRET}`, `key-${SECRET}`],
        new Error('D1_ERROR')
    )

describe('what Sentry gets to see', () => {
    it.each([
        ['https://fcm.googleapis.com/fcm/send/device-secret', 'https://fcm.googleapis.com/[removed]'],
        ['https://web.push.apple.com/device-secret', 'https://web.push.apple.com/[removed]'],
        [
            'https://updates.push.services.mozilla.com/wpush/v2/device-secret',
            'https://updates.push.services.mozilla.com/[removed]',
        ],
        [
            'https://wns2-par02p.notify.windows.com/w/?token=device-secret',
            'https://wns2-par02p.notify.windows.com/[removed]',
        ],
    ])('keeps only the push service of a request: %s', (url, expected) => {
        const event = {
            type: 'transaction',
            contexts: { trace: { data: { 'url.full': url } } },
            spans: [{ description: `POST ${url}`, data: { url, 'http.method': 'POST' } }],
            breadcrumbs: [{ category: 'fetch', data: { url, status_code: 201 } }],
        } as unknown as TransactionEvent

        const sent = sentryPrivacyOptions.beforeSendTransaction(event)

        expect(sent.spans?.[0]).toMatchObject({
            description: `POST ${expected}`,
            data: { url: expected, 'http.method': 'POST' },
        })
        expect(sent.breadcrumbs?.[0].data).toEqual({ url: expected, status_code: 201 })
        expect(JSON.stringify(sent)).not.toContain(SECRET)
    })

    it('leaves other requests alone', () => {
        const url = 'https://api.freifahren.org/v0/reports?city=berlin'
        const event = { type: 'transaction', spans: [{ description: `GET ${url}`, data: { url } }] }
        expect(sentryPrivacyOptions.beforeSendTransaction(event as unknown as TransactionEvent)).toMatchObject(event)
    })

    it('removes the values of a failed query, but keeps the query and the stack', () => {
        const error = queryError()
        const sent = sentryPrivacyOptions.beforeSend({
            exception: { values: [{ type: 'Error', value: error.message }] },
            extra: { error: { query: error.query, params: error.params } },
        } as unknown as ErrorEvent)
        expect(sent.exception?.values?.[0].value).toContain('delete from "push_subscriptions"')

        const log = sentryPrivacyOptions.beforeSendLog({
            level: 'error',
            message: error.message,
            attributes: { err: error, reason: error.message, stack: error.stack, statusCode: 500 },
        } as Log)
        expect(log.attributes).toMatchObject({ statusCode: 500, err: { name: error.name } })
        expect(log.attributes?.stack).toMatch(/params: \[removed\]\n\s+at /)

        expect(JSON.stringify([sent, log])).not.toContain(SECRET)
    })

    it('drops the body of requests that carry a push subscription', () => {
        const request = (path: string) =>
            sentryPrivacyOptions.beforeSend({
                request: { url: `https://api.freifahren.org/v0/${path}`, data: `{"auth":"${SECRET}"}` },
            } as unknown as ErrorEvent).request
        expect(request('notifications/subscription')).not.toHaveProperty('data')
        expect(request('reports')).toHaveProperty('data')
    })
})
