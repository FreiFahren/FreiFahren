import type { CityConfig, MapLineFilterGroup, RouteType } from '@freifahren/cities';

import type { Segments } from '@/api/transit';

type FilterableLine = { id: string; name: string; type: RouteType };
type Overrides = CityConfig['map']['lineFilterOverrides'];

const GROUP_ORDER: readonly MapLineFilterGroup[] = [
  'subway',
  's_bahn',
  'stadtbahn',
  'rack_railway',
  'tram',
  'bus',
  'train',
];

export function lineGroup(
  { type, name }: Pick<FilterableLine, 'type' | 'name'>,
  overrides?: Overrides,
): MapLineFilterGroup {
  const match = overrides?.find(
    (rule) => rule.type === type && (!rule.refPattern || rule.refPattern.test(name)),
  );
  return match?.group ?? (type === 'light_rail' ? 's_bahn' : type);
}

export function availableLineGroups(lines: readonly FilterableLine[], overrides?: Overrides) {
  const groups = new Set(lines.map((line) => lineGroup(line, overrides)));
  return GROUP_ORDER.filter((group) => groups.has(group));
}

export function filterLineVisibility<T extends FilterableLine>(
  segments: Segments,
  lines: T[],
  hiddenGroups: ReadonlySet<MapLineFilterGroup>,
  overrides?: Overrides,
): { segments: Segments; lines: T[] } {
  if (!hiddenGroups.size) return { segments, lines };

  // Segments can arrive before their line metadata, so don't assume an unmatched line is visible.
  const visibleLines = lines.filter((line) => !hiddenGroups.has(lineGroup(line, overrides)));
  const visibleIds = new Set(visibleLines.map((line) => line.id));

  return {
    lines: visibleLines,
    segments: {
      ...segments,
      features: segments.features.filter(({ properties }) => visibleIds.has(properties.line)),
    },
  };
}
