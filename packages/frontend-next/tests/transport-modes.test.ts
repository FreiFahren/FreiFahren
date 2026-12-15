import { expect, it } from 'vitest';

import type { Line } from '@/api/transit';
import { availableTransportModes, distinctLines, linesForMode } from '@/lib/transport-modes';

it('keeps Leipzig tram 2 and shuttle bus 2 selectable under their own modes', () => {
  const tram: Line = {
    id: '2-a',
    key: 'tram:2',
    name: '2',
    type: 'tram',
    transportMode: 'tram',
    stations: ['tram-stop'],
    color: '#000000',
    isCircular: false,
  };
  const bus: Line = {
    ...tram,
    id: '2-b',
    key: 'bus:2',
    type: 'bus',
    transportMode: 'bus',
    stations: ['bus-stop'],
  };
  const lines = [bus, tram];
  expect(availableTransportModes(lines)).toEqual(['tram', 'bus']);
  expect(distinctLines(lines)).toHaveLength(2);
  for (const line of lines) {
    const filtered = linesForMode(lines, line.transportMode);
    expect(distinctLines(filtered)).toEqual([line]);
  }
});
