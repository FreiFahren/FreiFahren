import { DurableObject } from 'cloudflare:workers'

import { type Bindings, pushKeys } from '../../app-env'

import { signPushToken } from './web-push'

type Stored = { authorization: string; publicKey: string; signedAt: number }

// Tokens are valid for 12 hours, so a reused one never runs out while a message is on its way.
const REUSE_MS = 6 * 60 * 60_000

// Signs the tokens that identify this server to the push services. Apple asks for a new one at most
// once per hour, so a single object keeps them for all cities.
export class PushTokens extends DurableObject<Bindings> {
    async authorization(pushService: string): Promise<string> {
        const keys = pushKeys(this.env)
        if (keys === undefined) throw new Error('Push notifications are not configured')
        // Cities that ask at the same time get the same token.
        return this.ctx.blockConcurrencyWhile(async () => {
            const stored = await this.ctx.storage.get<Stored>(pushService)
            const now = Date.now()
            if (stored?.publicKey === keys.publicKey && now - stored.signedAt < REUSE_MS) return stored.authorization
            const authorization = await signPushToken(pushService, keys)
            await this.ctx.storage.put<Stored>(pushService, {
                authorization,
                publicKey: keys.publicKey,
                signedAt: now,
            })
            return authorization
        })
    }
}
