import { z } from 'zod'

// The API's `/notifications` routes, called by the installed web app, and the payload its service
// worker receives.

// The API calls the endpoint it is given, so only the browsers' own push services are accepted.
const PUSH_SERVICE_HOSTS = [
    /^fcm\.googleapis\.com$/,
    /^updates\.push\.services\.mozilla\.com$/,
    /^(?:[a-z0-9-]+\.)*push\.apple\.com$/,
    /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/,
]

const isPushServiceUrl = (value: string): boolean => {
    const url = URL.parse(value)
    return (
        url !== null &&
        url.protocol === 'https:' &&
        url.port === '' &&
        url.username === '' &&
        PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname))
    )
}

const pushEndpointSchema = z.string().max(2048).refine(isPushServiceUrl, 'Unknown push service')

export const pushSubscriptionSchema = z
    .object({
        endpoint: pushEndpointSchema,
        // An uncompressed P-256 point and a 16-byte secret, base64url without padding.
        keys: z
            .object({
                p256dh: z.string().regex(/^B[\w-]{86}$/),
                auth: z.string().regex(/^[\w-]{22}$/),
            })
            .strict(),
        language: z.enum(['de', 'en']),
    })
    .strict()

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>

export const pushPresenceSchema = z
    .object({
        endpoint: pushEndpointSchema,
        appOpen: z.boolean(),
        at: z.number().int(),
    })
    .strict()

export type PushPresenceInput = z.infer<typeof pushPresenceSchema>

export const pushUnsubscribeSchema = z.object({ endpoint: pushEndpointSchema }).strict()

export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeSchema>

// Null while the API has no VAPID keys, which turns push notifications off.
export type PushPublicKey = { publicKey: string | null }

export type PushMessage = {
    title: string
    body: string
    // A newer message with the same tag replaces the older one.
    tag: string
    // Opened in the app when the notification is tapped.
    path: string
    // When the (newest) report was made, so the phone shows how old it is.
    timestamp: number
    // How many reports this message stands for. The app badge counts reports, not pushes.
    count?: number
}
