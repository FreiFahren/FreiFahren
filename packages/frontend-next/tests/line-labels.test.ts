import {
  CITIES,
  type CitySlug,
  HANNOVER,
  type MapLineFilterGroup,
  type RouteType,
  STUTTGART,
} from '@freifahren/cities';
import { describe, expect, it } from 'vitest';

import type { Line, Segments } from '../src/api/transit';
import { buildLineLabels, contrastTextColor } from '../src/components/map/line-labels';
import {
  availableLineGroups,
  filterLineVisibility,
  lineGroup,
} from '../src/components/map/line-visibility';

function line(id: string, color: string, stations: string[], type: Line['type'] = 'subway'): Line {
  return { id, name: id.replace(/-.*/, ''), type, isCircular: false, color, stations };
}

// Stations sit on a west-east row, one per letter, so a run's extent is readable from its ends.
const x = (station: string) => station.charCodeAt(0) - 'a'.charCodeAt(0);

function segmentsFor(lines: Pick<Line, 'id' | 'stations' | 'color'>[]): Segments {
  return {
    type: 'FeatureCollection',
    features: lines.flatMap((l) =>
      l.stations.slice(1).map((to, i) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [x(l.stations[i]), 0],
            [x(to), 0],
          ],
        },
        properties: { id: 0, line: l.id, from: l.stations[i], to, color: l.color },
      })),
    ),
  };
}

function labels(lines: Line[], secondaryTypes = new Set<string>()) {
  return buildLineLabels(segmentsFor(lines), lines, secondaryTypes).features.map((f) => ({
    ...f.properties,
    from: f.geometry.coordinates[0][0],
    to: f.geometry.coordinates[f.geometry.coordinates.length - 1][0],
  }));
}

describe('map line groups', () => {
  it.each<[CitySlug, string, RouteType, MapLineFilterGroup]>([
    ['stuttgart', 'U1', 'light_rail', 'stadtbahn'],
    ['stuttgart', 'S1', 'light_rail', 's_bahn'],
    ['stuttgart', '10', 'bus', 'bus'],
    ['leipzig', '10', 'tram', 'tram'],
    ['hannover', '5', 'tram', 'stadtbahn'],
    ['hannover', '5', 'light_rail', 'stadtbahn'],
    ['hannover', 'S5', 'light_rail', 's_bahn'],
    ['cologne', '18', 'tram', 'stadtbahn'],
    ['duesseldorf', 'U79', 'subway', 'stadtbahn'],
    ['duesseldorf', '701', 'tram', 'tram'],
    ['karlsruhe', 'S1', 'light_rail', 'stadtbahn'],
    ['karlsruhe', 'S2', 'light_rail', 'stadtbahn'],
    ['karlsruhe', 'S2', 'tram', 'stadtbahn'],
    ['karlsruhe', 'S3', 'light_rail', 's_bahn'],
    ['berlin', 'U1', 'subway', 'subway'],
    ['berlin', 'S1', 'light_rail', 's_bahn'],
    ['berlin', 'M10', 'tram', 'tram'],
    ['berlin', 'M29', 'bus', 'bus'],
    ['berlin', 'RE1', 'train', 'train'],
  ])('%s %s (%s) maps to %s', (city, name, type, group) => {
    expect(lineGroup({ name, type }, CITIES[city].map.lineFilterOverrides)).toBe(group);
  });

  it('lists only distinct groups present in the line data', () => {
    const lines = [
      line('5-a', '#7DAD4C', [], 'light_rail'),
      line('5-b', '#7DAD4C', [], 'tram'),
      line('S5', '#007734', [], 'light_rail'),
    ];
    expect(availableLineGroups(lines, HANNOVER.map.lineFilterOverrides)).toEqual([
      's_bahn',
      'stadtbahn',
    ]);
  });

  it('lets Stuttgart riders filter the rack railway independently of trams', () => {
    const rack = line('10', '#000000', ['a', 'b'], 'tram');
    const tram = line('21', '#000000', ['b', 'c'], 'tram');
    const overrides = STUTTGART.map.lineFilterOverrides;
    expect(availableLineGroups([rack], overrides)).toEqual(['rack_railway']);
    const lines = [rack, tram];
    expect(availableLineGroups(lines, overrides)).toEqual(['rack_railway', 'tram']);
    for (const [hidden, remaining] of [
      ['tram', rack],
      ['rack_railway', tram],
    ] as const) {
      const visible = filterLineVisibility(segmentsFor(lines), lines, new Set([hidden]), overrides);
      expect(visible).toEqual({
        lines: [remaining],
        segments: segmentsFor([remaining]),
      });
    }
  });

  it.each([true, false])(
    'keeps only known visible segments with buses hidden (bus metadata present: %s)',
    (hasBusMetadata) => {
      const subway = line('U1', '#007734', ['a', 'b']);
      const bus = line('M29', '#7DAD4C', ['a', 'b'], 'bus');
      const segments = segmentsFor([subway, bus, line('U2', '#16683D', ['a', 'b'])]);
      const lines = hasBusMetadata ? [subway, bus] : [subway];

      const visible = filterLineVisibility(segments, lines, new Set(['bus']));
      expect(visible.lines).toEqual([subway]);
      expect(visible.segments.features).toEqual(segments.features.slice(0, 1));
    },
  );

  it('hides all segments when a mode is hidden and line metadata is empty', () => {
    const segments = segmentsFor([line('U1', '#007734', ['a', 'b'])]);

    expect(filterLineVisibility(segments, [], new Set(['train'])).segments.features).toEqual([]);
  });

  it.each([true, false])(
    'returns the original segments and lines with no modes hidden (metadata present: %s)',
    (hasMetadata) => {
      const subway = line('U1', '#007734', ['a', 'b']);
      const segments = segmentsFor([subway]);
      const lines = hasMetadata ? [subway] : [];

      const visible = filterLineVisibility(segments, lines, new Set());
      expect(visible.segments).toBe(segments);
      expect(visible.lines).toBe(lines);
    },
  );
});

describe('buildLineLabels', () => {
  it('centers the remaining badge across the full track after filtering an overlapping group', () => {
    const lines = [
      line('U1', '#7DAD4C', ['b', 'c'], 'light_rail'),
      line('S1', '#007734', ['a', 'b', 'c', 'd'], 'light_rail'),
    ];
    const segments = segmentsFor(lines);
    expect(filterLineVisibility(segments, lines, new Set()).segments).toBe(segments);
    const visible = filterLineVisibility(
      segments,
      lines,
      new Set(['stadtbahn']),
      STUTTGART.map.lineFilterOverrides,
    );
    expect(visible.lines).toEqual([lines[1]]);
    expect(visible.segments.features).toEqual(segments.features.slice(1));

    const badges = buildLineLabels(visible.segments, visible.lines, new Set()).features;
    expect(badges).toHaveLength(1);
    expect(badges[0]).toMatchObject({
      properties: { label: 'S1', dx: 0 },
      geometry: {
        coordinates: [
          [0, 0],
          [1, 0],
          [2, 0],
          [3, 0],
        ],
      },
    });
  });

  it('labels a line once along its whole length', () => {
    const result = labels([line('U1', '#7DAD4C', ['a', 'b', 'c', 'd'])]);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ label: 'U1', from: 0, to: 3, dx: 0 });
  });

  it('shares one badge between same-coloured lines on the same track', () => {
    const result = labels([
      line('S5', '#007734', ['a', 'b', 'c', 'd']),
      line('S7', '#007734', ['d', 'c', 'b']),
    ]);

    expect(result.map((l) => [l.label, l.from, l.to])).toEqual([
      ['S5', 0, 1],
      ['S5 S7', 1, 3],
    ]);
  });

  it('puts differently coloured lines on the same track side by side', () => {
    const result = labels([
      line('U1', '#7DAD4C', ['a', 'b', 'c']),
      line('U3', '#16683D', ['a', 'b', 'c']),
    ]);

    expect(result.map((l) => l.label)).toEqual(['U1', 'U3']);
    expect(result[0].dx).toBeLessThan(0);
    expect(result[1].dx).toBe(-result[0].dx);
  });

  it('names a line once when two of its variants share a track', () => {
    const result = labels([
      line('S85-a', '#007734', ['a', 'b', 'c']),
      line('S85-b', '#007734', ['a', 'b', 'c']),
    ]);

    expect(result.map((l) => l.label)).toEqual(['S85']);
  });

  it('summarises a corridor too busy to list', () => {
    const names = ['M1', 'M2', 'M4', 'M5', 'M6', 'M8'];
    const result = labels(names.map((name) => line(name, '#be1414', ['a', 'b'], 'tram')));

    expect(result.map((l) => l.label)).toEqual(['M1 M2 M4 M5 +2']);
  });

  it('counts the lines of colours that got no badge on the last one', () => {
    const colors = ['#111111', '#222222', '#333333', '#444444', '#555555'];
    const result = labels(colors.map((color, i) => line(`U${i + 1}`, color, ['a', 'b'])));

    expect(result.map((l) => l.label)).toEqual(['U1', 'U2', 'U3 +2']);
  });

  it('marks a badge secondary only when every line on it is', () => {
    const result = labels(
      [line('M4', '#be1414', ['a', 'b'], 'tram'), line('U2', '#DA421E', ['c', 'd'])],
      new Set(['tram']),
    );

    expect(result.map((l) => [l.label, l.secondary])).toEqual([
      ['M4', true],
      ['U2', false],
    ]);
    expect(result[1].sortKey).toBeLessThan(result[0].sortKey);
  });
});

describe('contrastTextColor', () => {
  it('uses dark text on a light line colour and light text on a dark one', () => {
    expect(contrastTextColor('#F0D722')).toBe('#111111');
    expect(contrastTextColor('#224F86')).toBe('#ffffff');
  });
});
