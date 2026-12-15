import { expect, it, vi } from 'vitest';
import type { Report } from '@/api/reports';
import type { Line } from '@/api/transit';
import { stationLiveData } from '@/components/map/station-detail-data';
import { computeLineScores } from '@/components/reports/lineScores';
import { filterReportsByLine } from '@/components/reports/report-line-filter';
import { mergeLineVariants, resolveLineId } from '@/lib/line-variants';
import { tappedLines } from '@/lib/tapped-lines';

vi.mock('@/api/reports', () => ({ HOUR_MS: 3600000 }));
vi.mock('@/api/client', () => ({ fetchJson: vi.fn() }));

const bus: Line = {
  id: '2-a',
  name: '2',
  key: 'bus:2',
  type: 'bus',
  transportMode: 'bus',
  color: '#BD6FA7',
  stations: ['shared', 'messe'],
  isCircular: false,
};
const tram: Line = {
  ...bus,
  id: '2-b',
  key: 'tram:2',
  type: 'tram',
  transportMode: 'tram',
  color: '#ffcc00',
  stations: ['shared', 'meusdorf'],
};
const branch = { ...tram, id: '2-c', stations: ['shared', 'other'] };
const lines = [bus, tram, branch];

it('resolves a report by service before narrowing by direction at a shared stop', () => {
  const selection = { stationId: 'shared', lineKey: tram.key };
  expect(resolveLineId(selection, lines)).toBe(tram.id);
  expect(resolveLineId({ ...selection, directionStationId: 'other' }, lines)).toBe(branch.id);
  expect(resolveLineId({ ...selection, stationId: 'messe' }, lines)).toBeNull();
});
it('combines branches without merging bus and tram taps or station lists', () => {
  const features = lines.map(({ id }) => ({ layer: { id: 'hit' }, properties: { line: id } }));
  expect(mergeLineVariants(lines, '2')).toBeUndefined();
  expect(tappedLines(features, ['hit'], lines)).toEqual([bus, tram]);
  expect(mergeLineVariants(lines, tram.key)?.stations).toEqual(['shared', 'meusdorf', 'other']);
});
it('splits station-only scores between services and keeps named reports separate', () => {
  const reports: Report[] = [null, bus.id, tram.id, branch.id].map((lineId) => ({
    lineId,
    stationId: 'shared',
    timestamp: '2026-01-01T10:00:00Z',
    expiresAt: null,
    directionId: null,
    isPredicted: false,
  }));
  const stations = {
    shared: {
      id: 'shared',
      name: 'Shared',
      lines: lines.map((l) => l.id),
      coordinates: { latitude: 51, longitude: 12 },
    },
  };
  const { lineReports } = stationLiveData(
    stations.shared,
    lines,
    reports,
    Date.parse('2026-01-01T10:30:00Z'),
  );
  expect(lineReports.map((line) => [line.key, line.reportsInLastHour])).toEqual([
    ['tram:2', 2],
    ['bus:2', 1],
  ]);
  expect(computeLineScores(reports, stations, lines).map(({ key, score }) => [key, score])).toEqual(
    [
      ['tram:2', 2.5],
      ['bus:2', 1.5],
    ],
  );
  expect(filterReportsByLine(reports, lines, bus.key)).toEqual(reports.slice(0, 2));
});
