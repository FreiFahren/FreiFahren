import type { Line, LineType, Segments } from '@/api/transit';

export function filterVisibleSegments(
  segments: Segments,
  lines: Line[] | undefined,
  hidden: ReadonlySet<LineType>,
): Segments {
  // Segments can load before line metadata; keep drawing them until we know their types.
  if (!lines || !hidden.size) return segments;

  const hiddenIds = new Set(lines.filter((line) => hidden.has(line.type)).map((line) => line.id));
  return {
    ...segments,
    features: segments.features.filter(({ properties }) => !hiddenIds.has(properties.line)),
  };
}
