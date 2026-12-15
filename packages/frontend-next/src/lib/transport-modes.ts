import type { Line } from '@/api/transit';
import { TRANSPORT_MODES, type TransportMode } from '@freifahren/cities';

export function availableTransportModes(lines: readonly { transportMode: TransportMode }[]) {
  const modes = new Set(lines.map((line) => line.transportMode));
  return TRANSPORT_MODES.filter((mode) => modes.has(mode));
}

export function linesForMode(lines: Line[] | undefined, mode: TransportMode | 'all') {
  if (!lines) return [];
  return mode === 'all' ? lines : lines.filter((line) => line.transportMode === mode);
}

// Filter before collapsing direction variants. Tram and bus services can share a name.
export function distinctLines(lines: Line[]) {
  const byName = new Map<string, Line>();
  for (const line of lines) {
    if (!byName.has(line.name)) byName.set(line.name, line);
  }
  return [...byName.values()];
}

// A shared name such as Leipzig's "2" cannot select a mode until a tab or stop disambiguates it.
export function modeForLine(lines: Line[], name: string, stationId: string | null) {
  const modes = availableTransportModes(
    lines.filter((line) => line.name === name && (!stationId || line.stations.includes(stationId))),
  );
  return modes.length === 1 ? modes[0] : 'all';
}
