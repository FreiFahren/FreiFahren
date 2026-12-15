import { linesAtStation } from '@/lib/transport-modes';
import type { Report } from '@/api/reports';
import { compareLineOrder, type Line, type Stations } from '@/api/transit';

export type LineScore = Pick<Line, 'key' | 'name' | 'type' | 'transportMode'> & {
  score: number;
  fill: string;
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
    else scores.set(key, { key, name, type, transportMode, score: value, fill: color });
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
