const SAMPLE_TTL_MS = 60 * 1000

type Entry = { loadedAt: number; rows: Promise<unknown> }

const samples = new Map<string, Entry>()

// Each Worker isolate shares one in-flight read per city.
// Start the minute at read time so a slow query cannot extend the reuse window.
export const cachedPredictionSample = <T>(key: string, load: () => PromiseLike<T>, now = Date.now()): Promise<T> => {
    const entry = samples.get(key)
    if (entry !== undefined && now - entry.loadedAt < SAMPLE_TTL_MS) return entry.rows as Promise<T>

    // Drizzle queries run again on every then(), so settle the read once and hand out that result.
    const rows = Promise.resolve(load())
    samples.set(key, { loadedAt: now, rows })
    // A failed read must not stay cached for the rest of the minute.
    rows.catch(() => {
        if (samples.get(key)?.rows === rows) samples.delete(key)
    })
    return rows
}

export const clearPredictionSamples = (): void => {
    samples.clear()
}
