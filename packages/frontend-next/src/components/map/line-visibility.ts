import { useSyncExternalStore } from 'react';

import type { Line, LineType, Segments } from '@/api/transit';

// ponytail: visibility resets on reload; persist per city if it becomes a saved preference.
let hiddenTypes: ReadonlySet<LineType> = new Set();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHiddenLineTypes() {
  return useSyncExternalStore(subscribe, () => hiddenTypes);
}

export function setLineTypeVisible(type: LineType, visible: boolean) {
  const next = new Set(hiddenTypes);
  if (visible) next.delete(type);
  else next.add(type);
  hiddenTypes = next;
  for (const listener of listeners) listener();
}

export function filterVisibleSegments(
  segments: Segments,
  lines: Line[] | undefined,
  hidden: ReadonlySet<LineType>,
): Segments {
  if (!lines || !hidden.size) return segments;

  const hiddenIds = new Set(lines.filter((line) => hidden.has(line.type)).map((line) => line.id));
  return {
    ...segments,
    features: segments.features.filter(({ properties }) => !hiddenIds.has(properties.line)),
  };
}
