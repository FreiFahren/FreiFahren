import type { TransportMode } from '@freifahren/cities'

// Determine ambiguity on the whole network, before a station or mode filter hides a namesake.
// Unambiguous services keep their existing URLs. Direction variants always share a key.
export const withLineKeys = <T extends { name: string; transportMode: TransportMode }>(lines: T[]) => {
    const firstMode = new Map<string, TransportMode>()
    const ambiguous = new Set<string>()
    for (const { name, transportMode } of lines) {
        const first = firstMode.get(name)
        if (first === undefined) firstMode.set(name, transportMode)
        else if (first !== transportMode) ambiguous.add(name)
    }
    return lines.map((line) => ({
        ...line,
        key: ambiguous.has(line.name) ? `${line.transportMode}:${line.name}` : line.name,
    }))
}
