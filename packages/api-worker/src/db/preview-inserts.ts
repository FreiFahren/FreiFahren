// Keep each statement comfortably below D1’s 100 KB UTF-8 limit.
export const previewInserts = (
    prefix: string,
    tuples: Iterable<string>,
    suffix: string,
    maxBytes = 48_000
): string[] => {
    const encoder = new TextEncoder()
    const size = (s: string) => encoder.encode(s).byteLength
    const base = size(prefix) + size(suffix)
    const result: string[] = []
    let batch: string[] = []
    let bytes = base
    for (const tuple of tuples) {
        const length = size(tuple)
        if (base + length > maxBytes) throw new RangeError('Preview row exceeds statement budget')
        if (batch.length > 0 && bytes + length + 1 > maxBytes) {
            result.push(prefix + batch.join(',') + suffix)
            batch = []
            bytes = base
        }
        bytes += length + (batch.length > 0 ? 1 : 0)
        batch.push(tuple)
    }
    if (batch.length > 0) result.push(prefix + batch.join(',') + suffix)
    return result
}
