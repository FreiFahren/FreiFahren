import { BERLIN } from '@freifahren/cities';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { expect, it, vi } from 'vitest';

import { LINE_OPACITY, useTypedSegments } from '@/components/map/line-style';

vi.mock('@/lib/city', () => ({ currentCity: BERLIN }));
vi.mock('@/hooks/useRiskLayer', () => ({ useHiddenLineGroups: () => new Set() }));
vi.mock('@/api/reports', () => ({
  useReports: () => ({ data: [{ lineId: 'reported' }] }),
}));
vi.mock('@/api/transit', () => ({
  useLines: () => ({ data: lines }),
  useSegments: () => ({
    data: { features: lines.map(({ id }) => ({ properties: { line: id } })) },
  }),
}));

const lines = [
  { id: 'S1', type: 'light_rail', transportMode: 's_bahn' },
  { id: 'U2', type: 'subway', transportMode: 'subway' },
  { id: 'M27', type: 'bus', transportMode: 'bus' },
  { id: 'M10', type: 'tram', transportMode: 'tram' },
  { id: '100', type: 'bus', transportMode: 'bus' },
  { id: 'reported', type: 'bus', transportMode: 'bus' },
  { id: '5', type: 'tram', transportMode: 'stadtbahn' },
];

it('fades surface lines with zoom while keeping reported and rapid transit lines visible', () => {
  const opacity = createExpression(LINE_OPACITY);
  if (opacity.result === 'error') throw new Error(JSON.stringify(opacity.value));
  const segments = useTypedSegments()!;
  const ramp = (id: string) => {
    const { properties } = segments.features.find((f) => f.properties.line === id)!;
    return [0, 0.75, 1.5].map((offset) =>
      opacity.value.evaluate(
        { zoom: BERLIN.map.zoom + offset },
        { type: 'LineString', properties },
      ),
    );
  };
  for (const id of ['M27', 'M10', '100']) {
    expect(ramp(id), id).toEqual([0.2, expect.closeTo(0.525), 0.85]);
  }
  for (const id of ['S1', 'U2', 'reported', '5']) {
    expect(ramp(id), id).toEqual([1, 1, 1]);
  }
});
