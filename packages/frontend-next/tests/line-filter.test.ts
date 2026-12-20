import { HANNOVER } from '@freifahren/cities';
import { expect, it, vi } from 'vitest';

import {
  useMapLineVisibility,
  useTypedSegments,
  useTrunkStationsGeoJSON,
} from '@/components/map/line-style';
import { resetLineFilter, setLineGroupVisible } from '@/hooks/useRiskLayer';
import { track } from '@/lib/analytics';

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('@/lib/city', () => ({ currentCity: HANNOVER }));
vi.mock('@/api/reports', () => ({
  useReports: () => ({ data: [{ stationId: 'rail', lineId: 'S1' }] }),
}));
vi.mock('react', () => ({
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock('@/api/transit', () => {
  const lines = [
    { id: 'S1', transportMode: 's_bahn', name: 'S1', key: 'S1', type: 'light_rail' },
    { id: '5-a', transportMode: 'stadtbahn', name: '5', key: '5', type: 'light_rail' },
    { id: '5-b', transportMode: 'stadtbahn', name: '5', key: '5', type: 'tram' },
    { id: 'M27', transportMode: 'bus', name: 'M27', key: 'M27', type: 'bus' },
  ];
  return {
    useLines: () => ({ data: lines }),
    useStations: () => ({
      data: Object.entries({ rail: ['S1'], shared: ['S1', 'M27'], bus: ['M27'] }).map(
        ([id, lines]) => ({
          id,
          name: id,
          lines,
          coordinates: { latitude: 52, longitude: 13 },
        }),
      ),
    }),
    useSegments: () => ({
      data: { features: lines.map(({ id }) => ({ properties: { line: id } })) },
    }),
  };
});

it('promotes the last visible mode for paths, tap targets and badges until reset', () => {
  const useTiers = () =>
    useTypedSegments()?.features.map(({ properties }) => [properties.line, properties.secondary]);
  const initial = useTiers();
  expect(initial).toContainEqual(['M27', true]);
  expect(initial).toContainEqual(['5-b', false]);
  setLineGroupVisible('s_bahn', false);
  setLineGroupVisible('stadtbahn', false);
  expect(useTiers()).toEqual([['M27', false]]);
  expect(useMapLineVisibility()?.secondaryModes.size).toBe(0);
  setLineGroupVisible('stadtbahn', true);
  setLineGroupVisible('bus', false);
  expect(useTiers()).toEqual([
    ['5-a', false],
    ['5-b', false],
  ]);
  resetLineFilter();
  expect(useTiers()).toEqual(initial);
});

it('tracks only actual changes and one event for a reset', () => {
  vi.mocked(track).mockClear();
  setLineGroupVisible('bus', false);
  setLineGroupVisible('bus', false);
  resetLineFilter();
  resetLineFilter();
  expect(vi.mocked(track).mock.calls).toEqual([
    ['line_filter_changed', { group: 'bus', visible: false, hidden_count: 1 }],
    ['line_filter_reset', { hidden_count: 1 }],
  ]);
});

it('filters station dots and labels by visible services and promotes bus stops at overview zoom', () => {
  const useStops = () =>
    useTrunkStationsGeoJSON()?.features.map(({ properties }) => [
      properties.id,
      properties.trunk,
      properties.labelTier,
    ]);
  const initial = useStops();
  expect(initial).toEqual([
    ['rail', true, 1],
    ['shared', true, 1],
    ['bus', false, 2],
  ]);
  setLineGroupVisible('s_bahn', false);
  expect(useStops()).toEqual([
    ['shared', false, 2],
    ['bus', false, 2],
  ]);
  setLineGroupVisible('stadtbahn', false);
  expect(useStops()).toEqual([
    ['shared', true, 1],
    ['bus', true, 1],
  ]);
  setLineGroupVisible('bus', false);
  expect(useStops()).toEqual([]);
  resetLineFilter();
  expect(useStops()).toEqual(initial);
});

it('restores hidden modes on reload and clears them when all modes are shown', async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  async function reload() {
    vi.resetModules();
    return import('@/hooks/useRiskLayer');
  }

  try {
    setLineGroupVisible('bus', false);
    setLineGroupVisible('s_bahn', false);
    const restored = await reload();
    expect(restored.useHiddenLineGroups()).toEqual(new Set(['bus', 's_bahn']));
    restored.setLineGroupVisible('bus', true);
    const partial = await reload();
    expect(partial.useHiddenLineGroups()).toEqual(new Set(['s_bahn']));
    partial.setLineGroupVisible('s_bahn', true);
    const cleared = await reload();
    expect(cleared.useHiddenLineGroups().size).toBe(0);
    cleared.setLineGroupVisible('bus', false);
    cleared.resetLineFilter();
    expect((await reload()).useHiddenLineGroups().size).toBe(0);
  } finally {
    resetLineFilter();
    vi.unstubAllGlobals();
  }
});
