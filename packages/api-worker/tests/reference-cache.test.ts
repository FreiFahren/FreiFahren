import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { cachedReference, REFERENCE_CACHE_CONTROL, referenceCacheKey } from '../src/modules/transit/reference-cache'
import { transitCacheTag } from '../src/modules/transit/transit-cache-middleware'
import { TransitNetworkDataService } from '../src/modules/transit/transit-network-data-service'
import { db } from './test-db'

// The Workers pool provides a real caches.default (the DOM CacheStorage type lacks it).
const cache = (
    caches as unknown as {
        default: {
            match(request: Request): Promise<Response | undefined>
            put(request: Request, response: Response): Promise<void>
            delete(request: Request): Promise<boolean>
        }
    }
).default

// Storage is shared across suites (isolatedStorage: false); every key a test touches is
// deleted again so no other suite reads this file's fabricated reference data.
const usedKeys: Request[] = []

const internalKey = (citySlug: string, key: string, version?: string): Request => {
    const request = new Request(referenceCacheKey(citySlug, key, version))
    usedKeys.push(request)
    return request
}

afterEach(async () => {
    for (const key of usedKeys.splice(0)) {
        await cache.delete(key)
    }
})

const withCtx = async <T>(run: (ctx: ExecutionContext) => Promise<T>): Promise<T> => {
    const ctx = createExecutionContext()
    const result = await run(ctx)
    await waitOnExecutionContext(ctx)
    return result
}

describe('cachedReference (real Cache API)', () => {
    it('caches only ordered links for risk without replacing map geometry', async () => {
        const version = 'spec-segment-links'
        const linksKey = internalKey('berlin', 'segment-links', version)
        internalKey('berlin', 'segments', version)
        const transit = (ctx: ExecutionContext) =>
            new TransitNetworkDataService(db, 'berlin', { version, waitUntil: (promise) => ctx.waitUntil(promise) })

        const cold = await withCtx((ctx) => transit(ctx).getSegmentLinks())
        const entry = await cache.match(linksKey)
        expect(entry?.headers.get('Cache-Tag')).toBe(transitCacheTag('berlin'))
        expect(await entry?.json()).toEqual(cold)

        const map = await withCtx((ctx) => transit(ctx).getSegments())
        expect(map.features[0].geometry.coordinates.length).toBeGreaterThan(0)
        expect(cold).toEqual(map.features.map(({ properties: { id, line, from, to } }) => ({ id, line, from, to })))

        const select = vi.spyOn(db, 'select')
        try {
            expect(await withCtx((ctx) => transit(ctx).getSegmentLinks())).toEqual(cold)
            expect(select).not.toHaveBeenCalled()
        } finally {
            select.mockRestore()
        }
    })

    it('reuses data within a deployment without reading another deployment or city', async () => {
        const key = 'spec-versioned'
        const load = (city: string, version: string, value: number) => {
            internalKey(city, key, version)
            return withCtx((ctx) =>
                cachedReference(city, key, async () => value, {
                    version,
                    waitUntil: (promise) => ctx.waitUntil(promise),
                })
            )
        }

        expect(await load('berlin', 'old-version', 1)).toBe(1)
        expect(await load('berlin', 'new-version', 2)).toBe(2)
        expect(await load('berlin', 'new-version', 3)).toBe(2)
        expect(await load('hamburg', 'new-version', 4)).toBe(4)
    })

    it('invokes the loader once on a miss and serves the second call from the cache', async () => {
        internalKey('berlin', 'spec-read-through')
        const loader = vi.fn(async () => ({ answer: 42 }))

        const first = await withCtx((ctx) => cachedReference('berlin', 'spec-read-through', loader, ctx))
        const second = await withCtx((ctx) => cachedReference('berlin', 'spec-read-through', loader, ctx))

        expect(loader).toHaveBeenCalledTimes(1)
        expect(first).toEqual({ answer: 42 })
        expect(second).toEqual({ answer: 42 })
    })

    it('stores the entry with the city Cache-Tag, so the tag purge clears this layer too', async () => {
        const key = internalKey('berlin', 'spec-tag')
        await withCtx((ctx) => cachedReference('berlin', 'spec-tag', async () => 'tagged', ctx))

        const entry = await cache.match(key)
        expect(entry).toBeDefined()
        expect(entry!.headers.get('Cache-Tag')).toBe(transitCacheTag('berlin'))
        expect(entry!.headers.get('Cache-Control')).toBe(REFERENCE_CACHE_CONTROL)
    })

    it('honors a shorter lifetime for date-scoped insights', async () => {
        const key = internalKey('berlin', 'spec-city-profile')
        await withCtx((ctx) =>
            cachedReference('berlin', 'spec-city-profile', async () => ({ hours: [] }), ctx, 'public, max-age=30')
        )
        const entry = await cache.match(key)
        expect(entry?.headers.get('Cache-Control')).toBe('public, max-age=30')
        expect(entry?.headers.get('Cache-Tag')).toBe(transitCacheTag('berlin'))
    })

    it('namespaces cached values by resource key', async () => {
        internalKey('berlin', 'stations')
        internalKey('berlin', 'lines')
        const loader = vi.fn(async () => 'from-loader')
        const value = await withCtx((ctx) => cachedReference('berlin', 'stations', loader, ctx))

        expect(loader).toHaveBeenCalledTimes(1)
        expect(value).toBe('from-loader')
        expect(await cache.match(new Request(referenceCacheKey('berlin', 'lines')))).toBeUndefined()
    })

    it('skips the cache write without an ExecutionContext, so the next call loads again', async () => {
        internalKey('berlin', 'spec-no-ctx')
        const loader = vi.fn(async () => 'uncached')

        expect(await cachedReference('berlin', 'spec-no-ctx', loader, undefined)).toBe('uncached')
        expect(await cachedReference('berlin', 'spec-no-ctx', loader, undefined)).toBe('uncached')

        expect(loader).toHaveBeenCalledTimes(2)
    })
})
