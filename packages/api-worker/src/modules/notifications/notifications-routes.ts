import {
    type PushPublicKey,
    pushPresenceSchema,
    pushSubscriptionSchema,
    pushUnsubscribeSchema,
} from '@freifahren/contracts/push-notifications'

import { type Env, runInBackground } from '../../app-env'
import { defineRoute } from '../../common/router'

// Long enough to lock the phone and see the message arrive there.
const TEST_DELAY_MS = 3_000

export const getPushPublicKey = defineRoute<Env>()({
    method: 'get',
    path: '/public-key',
    handler: (c) => c.json({ publicKey: c.get('pushNotificationsService').publicKey } satisfies PushPublicKey),
})

export const postPushSubscription = defineRoute<Env>()({
    method: 'post',
    path: '/subscription',
    schemas: { json: pushSubscriptionSchema },
    handler: async (c) => {
        // Anyone can call this, and every stored endpoint costs a request per report.
        const ip = c.req.header('CF-Connecting-IP')
        if (ip !== undefined && (await c.env.PUSH_SUBSCRIPTION_LIMIT?.limit({ key: ip }))?.success === false) {
            return c.json({ message: 'Too many requests' }, 429)
        }
        await c.get('pushNotificationsService').subscribe(c.req.valid('json'))
        return c.json({ ok: true })
    },
})

export const deletePushSubscription = defineRoute<Env>()({
    method: 'delete',
    path: '/subscription',
    schemas: { json: pushUnsubscribeSchema },
    handler: async (c) => {
        await c.get('pushNotificationsService').unsubscribe(c.req.valid('json').endpoint)
        return c.json({ ok: true })
    },
})

export const postPushPresence = defineRoute<Env>()({
    method: 'post',
    path: '/presence',
    schemas: { json: pushPresenceSchema },
    handler: async (c) => {
        const updated = await c.get('pushNotificationsService').updatePresence(c.req.valid('json'))
        if (!updated) return c.json({ message: 'Not found' }, 404)
        return c.json({ ok: true })
    },
})

export const postTestNotification = defineRoute<Env>()({
    method: 'post',
    path: '/test',
    schemas: { json: pushSubscriptionSchema },
    handler: async (c) => {
        if (c.env.NODE_ENV === 'production' && c.env.REPORT_GATE_MODE !== 'preview-open') {
            return c.json({ message: 'Not found' }, 404)
        }
        const service = c.get('pushNotificationsService')
        const sent = new Promise((resolve) => setTimeout(resolve, TEST_DELAY_MS)).then(() =>
            service.sendTest(c.req.valid('json'))
        )
        // Closing the app to see the message arrive drops this request, which must not cancel it.
        runInBackground(
            c,
            sent.catch(() => undefined)
        )
        await sent
        return c.json({ ok: true })
    },
})
