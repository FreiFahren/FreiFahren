import { HOUR_MS, type Report } from '@/api/reports';
import { compareLineOrder, type Line, type Station } from '@/api/transit';

export type StationLineReports = Pick<Line, 'key' | 'name' | 'transportMode'> & {
  reportsInLast24Hours: number;
  reportsInLastHour: number;
};

export function stationLiveData(
  station: Station,
  lines: Line[] | undefined,
  reports: Report[] | undefined,
  now = Date.now(),
) {
  const byKey = new Map<string, StationLineReports>();
  const lineById = new Map<string, StationLineReports>();
  for (const { id, key, name, transportMode } of lines ?? []) {
    if (!station.lines.includes(id)) continue;
    const service = byKey.get(key) ?? {
      key,
      name,
      transportMode,
      reportsInLast24Hours: 0,
      reportsInLastHour: 0,
    };
    byKey.set(key, service);
    lineById.set(id, service);
  }
  const lastHourStart = now - HOUR_MS;

  for (const report of reports ?? []) {
    if (report.isPredicted) continue;

    const line = report.lineId ? lineById.get(report.lineId) : undefined;
    if (!line) continue;

    line.reportsInLast24Hours += 1;
    if (new Date(report.timestamp).getTime() >= lastHourStart) line.reportsInLastHour += 1;
  }

  return { lineReports: [...byKey.values()].sort(compareLineOrder) };
}

export function sortStationLineReports(lineReports: StationLineReports[]): StationLineReports[] {
  return [...lineReports].sort(
    (a, b) =>
      b.reportsInLastHour - a.reportsInLastHour ||
      b.reportsInLast24Hours - a.reportsInLast24Hours ||
      compareLineOrder(a, b),
  );
}
