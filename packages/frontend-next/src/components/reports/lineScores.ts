import type { ReportSummary } from '@/api/insights';
import type { Report } from '@/api/reports';
import { compareLineOrder, type Line, type Stations } from '@/api/transit';
import { linesAtStation } from '@/lib/transport-modes';

export type LineScore = Pick<Line, 'key' | 'name' | 'type' | 'transportMode'> & {
  score: number;
  fill: string;
  /** Local hour (0–23) with the most reports, or null when there are none. */
  peakHour: number | null;
};

/**
 * A report that names a line counts as a full point for that line. A report without a line
 * is spread evenly across every line the station serves — a station on U2 and U3 adds 0.5 to each.
 */
export function computeLineScores(
  reports: Report[],
  stations: Stations | undefined,
  lines: Line[] | undefined,
): LineScore[] {
  if (!lines) return [];

  const scores = new Map<string, LineScore>();
  const lineById = new Map(lines.map((line) => [line.id, line]));
  const add = ({ key, name, type, transportMode, color }: Line, value: number) => {
    const current = scores.get(key);
    if (current) current.score += value;
    else
      scores.set(key, {
        key,
        name,
        type,
        transportMode,
        score: value,
        fill: color,
        peakHour: null,
      });
  };
  for (const report of reports) {
    if (report.lineId) {
      const line = lineById.get(report.lineId);
      if (line) add(line, 1);
      continue;
    }
    const served = linesAtStation(stations?.[report.stationId], lines);
    for (const line of served) add(line, 1 / served.length);
  }
  return [...scores.values()].sort((a, b) => b.score - a.score || compareLineOrder(a, b));
}

/** Joins the server's per-line statistics with the line styling the list renders. */
export function toLineScores(
  statistics: ReportSummary | undefined,
  lines: Line[] | undefined,
): LineScore[] {
  if (!statistics || !lines) return [];

  const lineByKey = new Map<string, Line>();
  for (const line of lines) {
    if (!lineByKey.has(line.key)) lineByKey.set(line.key, line);
  }

  return statistics.lines
    .flatMap((entry) => {
      const line = lineByKey.get(entry.key);
      if (!line) return [];
      const peak = Math.max(...entry.hours);
      return [
        {
          key: line.key,
          name: line.name,
          type: line.type,
          transportMode: line.transportMode,
          score: entry.score,
          fill: line.color,
          peakHour: peak > 0 ? entry.hours.indexOf(peak) : null,
        },
      ];
    })
    .sort((a, b) => b.score - a.score || compareLineOrder(a, b));
}
