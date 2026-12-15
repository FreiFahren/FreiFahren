import type { Report } from '@/api/reports';
import type { Line } from '@/api/transit';

export function filterReportsByLine(
  reports: Report[],
  lines: Line[] | undefined,
  lineName: string | undefined,
): Report[] {
  if (!lineName || !lines) return reports;

  const lineIds = new Set(lines.filter((line) => line.name === lineName).map((line) => line.id));
  const stationIds = new Set(
    lines.filter((line) => line.name === lineName).flatMap((line) => line.stations),
  );

  return reports.filter(
    (report) =>
      (report.lineId !== null && lineIds.has(report.lineId)) ||
      (report.lineId === null && stationIds.has(report.stationId)),
  );
}
