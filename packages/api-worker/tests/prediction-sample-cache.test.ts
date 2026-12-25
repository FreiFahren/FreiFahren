import { afterEach, describe, expect, it, vi } from 'vitest'

import { cachedPredictionSample, clearPredictionSamples } from '../src/modules/reports/prediction-sample-cache'

describe('prediction sample cache', () => {
    afterEach(() => {
        clearPredictionSamples()
    })

    it('reads once per city within a minute and again after it', async () => {
        const load = vi.fn(async () => ['row'])
        const start = 1_000_000

        await cachedPredictionSample('berlin', load, start)
        await cachedPredictionSample('berlin', load, start + 59_000)
        expect(load).toHaveBeenCalledTimes(1)

        await cachedPredictionSample('hamburg', load, start + 59_000)
        expect(load).toHaveBeenCalledTimes(2)

        await cachedPredictionSample('berlin', load, start + 60_000)
        expect(load).toHaveBeenCalledTimes(3)
    })

    it('shares one read between requests that arrive while it loads', async () => {
        let resolve: (rows: string[]) => void = () => {}
        const load = vi.fn(() => new Promise<string[]>((done) => (resolve = done)))

        const first = cachedPredictionSample('berlin', load, 0)
        const second = cachedPredictionSample('berlin', load, 10)
        resolve(['row'])

        expect(await first).toEqual(['row'])
        expect(await second).toEqual(['row'])
        expect(load).toHaveBeenCalledTimes(1)
    })

    it('reads again right away after a failed read', async () => {
        const load = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(['row'])

        await expect(cachedPredictionSample('berlin', load, 0)).rejects.toThrow('unavailable')
        expect(await cachedPredictionSample('berlin', load, 1)).toEqual(['row'])
        expect(load).toHaveBeenCalledTimes(2)
    })

    it('runs a lazy query once and shares its result', async () => {
        let runs = 0
        const query: PromiseLike<string[]> = {
            then: (onFulfilled, onRejected) => {
                runs += 1
                return Promise.resolve(['row']).then(onFulfilled, onRejected)
            },
        }

        expect(await cachedPredictionSample('berlin', () => query, 0)).toEqual(['row'])
        expect(await cachedPredictionSample('berlin', () => query, 10)).toEqual(['row'])
        expect(await cachedPredictionSample('berlin', () => query, 20)).toEqual(['row'])
        expect(runs).toBe(1)
    })
})
