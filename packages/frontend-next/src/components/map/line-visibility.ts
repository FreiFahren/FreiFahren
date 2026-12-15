import type { TransportMode } from '@freifahren/cities';
import type { Line, Segments } from '@/api/transit';
import { availableTransportModes } from '@/lib/transport-modes';

export function mapLineVisibility(all: Line[], hidden: ReadonlySet<TransportMode>) {
  // Older cached responses only have route types. Match the API fallback before filtering
  // so paths, station dots and badges all use the same mode.
  const resolved = all.some((line) => line.transportMode == null)
    ? all.map((line) => ({
        ...line,
        transportMode: line.transportMode ?? (line.type === 'light_rail' ? 's_bahn' : line.type),
      }))
    : all;
  const lines = hidden.size ? resolved.filter((line) => !hidden.has(line.transportMode)) : resolved;
  // With no filter we can draw geometry even before the line metadata arrives.
  const ids = hidden.size ? new Set(lines.map((line) => line.id)) : null;
  const modes = availableTransportModes(lines);
  const surface = modes.filter((mode) => mode === 'tram' || mode === 'bus');
  // Give the first surface mode full opacity when no rapid transit remains.
  const secondaryModes = new Set<TransportMode>(
    surface.length === modes.length ? surface.slice(1) : surface,
  );

  return {
    lines,
    ids,
    secondaryModes,
    filterSegments(segments: Segments) {
      if (!ids) return segments;
      return {
        ...segments,
        features: segments.features.filter(({ properties }) => ids.has(properties.line)),
      };
    },
  };
}
