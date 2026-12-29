import { encryptNotification, vapidHeaders } from '@block65/webcrypto-web-push'
import type { PushMessage } from '@freifahren/contracts/push-notifications'

import type { VapidKeys } from './vapid'

export type PushTarget = { endpoint: string; p256dh: string; auth: string }

// `gone` means the browser dropped the subscription and it will never work again.
export type PushResult = 'delivered' | 'gone' | 'failed'

// An undelivered sighting is stale by the time a phone comes back online much later.
const MESSAGE_TTL_SECONDS = 15 * 60
const REQUEST_TIMEOUT_MS = 10_000
// Mozilla wraps the encrypted body in base64url and JSON for its 4096-byte mobile bridge.
// Pad with JSON whitespace to hide message lengths without filling the entire Web Push record.
const MOZILLA_PADDED_BYTES = 2048
const SUBJECT = 'https://freifahren.org'

// The `Authorization` header for every message to one push service, given by its origin.
export const signPushToken = async (pushService: string, keys: VapidKeys): Promise<string> => {
    const { headers } = await vapidHeaders(
        { endpoint: pushService, expirationTime: null, keys: { p256dh: '', auth: '' } },
        { subject: SUBJECT, ...keys }
    )
    return headers.authorization
}

export const createPushSender = (authorize: (pushService: string) => Promise<string>) => {
    const tokens = new Map<string, Promise<string>>()
    const authorization = (pushService: string): Promise<string> => {
        const token = tokens.get(pushService) ?? authorize(pushService)
        tokens.set(pushService, token)
        return token
    }

    return async (target: PushTarget, message: PushMessage): Promise<{ result: PushResult; status: number | null }> => {
        try {
            const { endpoint, p256dh, auth } = target
            const service = new URL(endpoint)
            const mozilla = service.hostname === 'updates.push.services.mozilla.com'
            const plaintext = new TextEncoder().encode(JSON.stringify(message))
            let payload = plaintext
            if (mozilla && plaintext.byteLength < MOZILLA_PADDED_BYTES) {
                payload = new Uint8Array(MOZILLA_PADDED_BYTES).fill(0x20)
                payload.set(plaintext)
            }
            const body = await encryptNotification(
                { endpoint, expirationTime: null, keys: { p256dh, auth } },
                payload,
                { pad: !mozilla }
            )
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    Authorization: await authorization(service.origin),
                    TTL: String(MESSAGE_TTL_SECONDS),
                    Urgency: 'high',
                    'Content-Encoding': 'aes128gcm',
                    'Content-Type': 'application/octet-stream',
                },
                body,
                redirect: 'manual',
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            })
            // An unread body keeps holding one of the few connections a Worker may have open.
            await response.body?.cancel()
            if (response.ok) return { result: 'delivered', status: response.status }
            const gone = response.status === 404 || response.status === 410
            return { result: gone ? 'gone' : 'failed', status: response.status }
        } catch {
            return { result: 'failed', status: null }
        }
    }
}
