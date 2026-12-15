import { availableTransportModes } from '@/lib/transport-modes';
import { describe, expect, it } from 'vitest';

import type { Line, Segments } from '../src/api/transit';
import { buildLineLabels, contrastTextColor } from '../src/components/map/line-labels';
import { mapLineVisibility } from '../src/components/map/line-visibility';

function filterLineVisibility(
  segments: Segments,
  lines: Line[],
  hidden: Set<Line['transportMode']>,
) {
  const visible = mapLineVisibility(lines, hidden);
  return { lines: visible.lines, segments: visible.filterSegments(segments) };
}

function line(
  id: string,
  color: string,
  stations: string[],
  type: Line['type'] = 'subway',
  transportMode: Line['transportMode'] = type === 'light_rail' ? 's_bahn' : type,
): Line {
  return {
    id,
    key: id.replace(/-.*/, ''),
    name: id.replace(/-.*/, ''),
    type,
    transportMode,
    isCircular: false,
    color,
    stations,
  };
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

function labels(lines: Line[], secondaryModes = new Set<string>()) {
  return buildLineLabels(segmentsFor(lines), lines, secondaryModes).features.map((f) => ({
    ...f.properties,
    from: f.geometry.coordinates[0][0],
    to: f.geometry.coordinates[f.geometry.coordinates.length - 1][0],
  }));
}

describe('map line groups', () => {
  it('lists only distinct groups present in the line data', () => {
    const lines = [
      line('5-a', '#7DAD4C', [], 'light_rail', 'stadtbahn'),
      line('5-b', '#7DAD4C', [], 'tram', 'stadtbahn'),
      line('S5', '#007734', [], 'light_rail'),
    ];
    expect(availableTransportModes(lines)).toEqual(['s_bahn', 'stadtbahn']);
  });

  it('groups Stuttgart line 10 with Stadtbahn lines for visibility and zoom', () => {
    const lines = [
      line('10', '#000000', ['a', 'b'], 'tram', 'stadtbahn'),
      line('U1', '#000000', ['b', 'c'], 'light_rail', 'stadtbahn'),
      line('42', '#ff0000', ['a', 'c'], 'bus'),
    ];
    expect(availableTransportModes(lines)).toEqual(['stadtbahn', 'bus']);
    const visible = mapLineVisibility(lines, new Set(['bus']));
    expect(visible.lines.map((l) => l.id)).toEqual(['10', 'U1']);
    expect(visible.secondaryModes.size).toBe(0);
    const hidden = mapLineVisibility(lines, new Set(['stadtbahn']));
    expect(hidden.filterSegments(segmentsFor(lines))).toEqual(segmentsFor([lines[2]]));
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
      line('U1', '#7DAD4C', ['b', 'c'], 'light_rail', 'stadtbahn'),
      line('S1', '#007734', ['a', 'b', 'c', 'd'], 'light_rail'),
    ];
    const segments = segmentsFor(lines);
    expect(filterLineVisibility(segments, lines, new Set()).segments).toBe(segments);
    const visible = filterLineVisibility(segments, lines, new Set(['stadtbahn']));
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
