import type { Line, Station } from '@/api/transit';
import { TRANSPORT_MODES, type TransportMode } from '@freifahren/cities';

export function availableTransportModes(lines: readonly { transportMode: TransportMode }[]) {
  const modes = new Set(lines.map((line) => line.transportMode));
  return TRANSPORT_MODES.filter((mode) => modes.has(mode));
}

export function linesForMode(lines: Line[] | undefined, mode: TransportMode | 'all') {
  if (!lines) return [];
  return mode === 'all' ? lines : lines.filter((line) => line.transportMode === mode);
}

export function linesAtStation(station: Station | undefined, lines: Line[] | undefined) {
  if (!station || !lines) return [];
  return distinctLines(lines.filter((line) => station.lines.includes(line.id)));
}

export function distinctLines(lines: Line[]) {
  const byKey = new Map<string, Line>();
  for (const line of lines) {
    if (!byKey.has(line.key)) byKey.set(line.key, line);
  }
  return [...byKey.values()];
}
