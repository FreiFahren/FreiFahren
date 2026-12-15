import type { TransportMode } from '@freifahren/cities';
import type { Line, Segments } from '@/api/transit';
import { availableTransportModes } from '@/lib/transport-modes';

export function mapLineVisibility(all: Line[], hidden: ReadonlySet<TransportMode>) {
  const lines = hidden.size ? all.filter((line) => !hidden.has(line.transportMode)) : all;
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
