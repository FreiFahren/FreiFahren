import type { CityConfig, MapLineFilterGroup, RouteType } from '@freifahren/cities';

import type { Segments } from '@/api/transit';

type FilterableLine = { id: string; name: string; type: RouteType };
type Overrides = CityConfig['map']['lineFilterOverrides'];

const GROUP_ORDER: readonly MapLineFilterGroup[] = [
  'subway',
  's_bahn',
  'stadtbahn',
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
  if (!hiddenGroups.size || !lines.length) return { segments, lines };

  const hiddenIds = new Set<string>();
  for (const line of lines) {
    if (hiddenGroups.has(lineGroup(line, overrides))) hiddenIds.add(line.id);
  }
  if (!hiddenIds.size) return { segments, lines };

  // Segments can load before their line metadata; only hide known line IDs.
  return {
    lines: lines.filter((line) => !hiddenIds.has(line.id)),
    segments: {
      ...segments,
      features: segments.features.filter(({ properties }) => !hiddenIds.has(properties.line)),
    },
  };
}
