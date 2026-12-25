import type { SessionsService } from '@freifahren/contracts/auth'
import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { generateVapidKeys } from '../src/modules/notifications/vapid'
import { runNightlyJobs } from '../src/scheduled'
import { createUsersDb, userPreferences } from '../src/db/users'
import { db, pushSubscriptions } from './test-db'
import { appRequestWithRedirect, resetTestEnv, setTestEnv, testEnv } from './test-utils'

const usersDb = createUsersDb(env.USERS_DB)

const SESSION = {
    user: { id: 'user-1', email: 'rider@example.org' },
    session: { id: 'session-1', expiresAt: '2030-01-01T00:00:00.000Z' },
}

const OTHER_SESSION = {
    user: { id: 'user-2', email: 'other@example.org' },
    session: { id: 'session-2', expiresAt: '2030-01-01T00:00:00.000Z' },
}

const fakeAuth = (): SessionsService => ({
    getSession: async ({ authorization }) => {
        if (authorization === 'Bearer user-1') return SESSION
        if (authorization === 'Bearer user-2') return OTHER_SESSION
        return null
    },
})

const internalCode = async (response: Response) =>
    ((await response.json()) as { details?: { internal_code?: string } }).details?.internal_code

const preferencesRequest = (method: string, init: RequestInit = {}, token?: string) => {
    const headers = new Headers(init.headers)
    if (token !== undefined) headers.set('Authorization', `Bearer ${token}`)
    if (init.body !== undefined && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    return appRequestWithRedirect('/preferences', { ...init, method, headers })
}

beforeEach(() => {
    setTestEnv({ AUTH: fakeAuth() })
})

afterEach(async () => {
    vi.useRealTimers()
    resetTestEnv()
    await usersDb.delete(userPreferences)
    await db.delete(pushSubscriptions)
})

describe('user preferences', () => {
    it('returns null until the rider chose', async () => {
        const response = await preferencesRequest('GET', {}, 'user-1')
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ notificationsEnabled: null })
    })

    it('stores one row per user and updates it in place', async () => {
        expect(
            (await preferencesRequest('PATCH', { body: JSON.stringify({ notificationsEnabled: true }) }, 'user-1'))
                .status
        ).toBe(200)
        expect(
            (await preferencesRequest('PATCH', { body: JSON.stringify({ notificationsEnabled: false }) }, 'user-1'))
                .status
        ).toBe(200)
        expect(await (await preferencesRequest('GET', {}, 'user-1')).json()).toEqual({ notificationsEnabled: false })

        expect(
            (await preferencesRequest('PATCH', { body: JSON.stringify({ notificationsEnabled: true }) }, 'user-2'))
                .status
        ).toBe(200)
        expect(await (await preferencesRequest('GET', {}, 'user-1')).json()).toEqual({ notificationsEnabled: false })
        expect(await (await preferencesRequest('GET', {}, 'user-2')).json()).toEqual({ notificationsEnabled: true })

        const rows = await usersDb.select().from(userPreferences)
        expect(rows).toHaveLength(2)
        expect(rows.map((row) => row.userId).sort()).toEqual(['user-1', 'user-2'])
        expect(rows.every((row) => row.updatedAt instanceof Date)).toBe(true)
    })

    it('removes the row', async () => {
        expect(
            (await preferencesRequest('PATCH', { body: JSON.stringify({ notificationsEnabled: true }) }, 'user-1'))
                .status
        ).toBe(200)
        expect((await preferencesRequest('DELETE', {}, 'user-1')).status).toBe(200)
        expect(await (await preferencesRequest('GET', {}, 'user-1')).json()).toEqual({ notificationsEnabled: null })
        expect(await usersDb.select().from(userPreferences)).toHaveLength(0)
    })

    it('keeps one choice for every city', async () => {
        const inCity = (method: string, city: string, body?: string) =>
            appRequestWithRedirect(`/preferences?city=${city}`, {
                method,
                headers: { Authorization: 'Bearer user-1', 'Content-Type': 'application/json' },
                body,
            })
        const saved = await inCity('PATCH', 'berlin', JSON.stringify({ notificationsEnabled: true }))
        expect(saved.status).toBe(200)
        expect(await (await inCity('GET', 'leipzig')).json()).toEqual({ notificationsEnabled: true })
    })

    it('answers 503 when the database is not bound', async () => {
        setTestEnv({ AUTH: fakeAuth(), USERS_DB: undefined })
        const response = await preferencesRequest('GET', {}, 'user-1')
        expect(response.status).toBe(503)
        expect(await internalCode(response)).toBe('PREFERENCES_UNAVAILABLE')
    })

    it('answers 401 when signed out', async () => {
        for (const method of ['GET', 'PATCH', 'DELETE'] as const) {
            const init = method === 'PATCH' ? { body: JSON.stringify({ notificationsEnabled: true }) } : {}
            const missing = await preferencesRequest(method, init)
            const unknown = await preferencesRequest(method, init, 'expired')
            expect(missing.status).toBe(401)
            expect(unknown.status).toBe(401)
            expect(await internalCode(missing)).toBe('UNAUTHENTICATED')
            expect(await internalCode(unknown)).toBe('UNAUTHENTICATED')
        }
    })

    it('answers 503 when the auth service is not bound', async () => {
        setTestEnv({ AUTH: undefined })
        const response = await preferencesRequest('GET', {}, 'user-1')
        expect(response.status).toBe(503)
        expect(await internalCode(response)).toBe('AUTH_UNAVAILABLE')
    })

    it.each([
        { notificationsEnabled: 'yes' },
        { notificationsEnabled: null },
        { notificationsEnabled: true, extra: true },
        {},
    ])('rejects %j', async (body) => {
        const response = await preferencesRequest('PATCH', { body: JSON.stringify(body) }, 'user-1')
        expect(response.status).toBe(400)
        expect(await usersDb.select().from(userPreferences)).toHaveLength(0)
    })

    it('keeps the preference after stale device subscriptions are pruned', async () => {
        const vapidKeys = await generateVapidKeys()
        setTestEnv({
            AUTH: fakeAuth(),
            VAPID_PUBLIC_KEY: vapidKeys.publicKey,
            VAPID_PRIVATE_KEY: vapidKeys.privateKey,
        })
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 201 }))

        expect(
            (await preferencesRequest('PATCH', { body: JSON.stringify({ notificationsEnabled: true }) }, 'user-1'))
                .status
        ).toBe(200)

        const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
            'deriveBits',
        ])) as CryptoKeyPair
        const publicKey = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
        const auth = crypto.getRandomValues(new Uint8Array(16))
        const toBase64Url = (bytes: Uint8Array) =>
            btoa(String.fromCharCode(...bytes))
                .replaceAll('+', '-')
                .replaceAll('/', '_')
                .replaceAll('=', '')

        vi.useFakeTimers({ toFake: ['Date'] })
        const subscribed = await appRequestWithRedirect('/notifications/subscription', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                endpoint: 'https://fcm.googleapis.com/fcm/send/device',
                keys: { p256dh: toBase64Url(publicKey), auth: toBase64Url(auth) },
                language: 'de',
            }),
        })
        expect(subscribed.status).toBe(200)
        expect(await db.select().from(pushSubscriptions)).toHaveLength(1)

        vi.setSystemTime(Date.now() + 31 * 60_000)
        await runNightlyJobs(testEnv())

        expect(await db.select().from(pushSubscriptions)).toHaveLength(0)
        expect(await (await preferencesRequest('GET', {}, 'user-1')).json()).toEqual({ notificationsEnabled: true })
        expect(await usersDb.select().from(userPreferences)).toHaveLength(1)
    })

    it('allows a preflight with authorization', async () => {
        const response = await appRequestWithRedirect('/preferences', {
            method: 'OPTIONS',
            headers: {
                Origin: 'http://localhost:1871',
                'Access-Control-Request-Method': 'PATCH',
                'Access-Control-Request-Headers': 'Authorization, Content-Type',
            },
        })
        expect(response.status).toBe(204)
        expect(response.headers.get('Access-Control-Allow-Methods')).toContain('PATCH')
        expect(response.headers.get('Access-Control-Allow-Methods')).toContain('DELETE')
        expect(response.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('authorization')
    })
})
