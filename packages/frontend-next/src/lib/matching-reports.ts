import type { Report } from '@/api/reports';
import type { Line, SegmentProperties } from '@/api/transit';
import { isReportLive } from '@/lib/report-decay';

export type ReportReference = Pick<Report, 'stationId' | 'lineId' | 'directionId' | 'timestamp'>;

export type MatchingReport =
  | { kind: 'same_station'; report: Report }
  | { kind: 'direction'; agreement: 'unknown' | 'toward' | 'matching'; report: Report };

type Paths = { distance: Map<string, number>; ways: Map<string, number> };

export const reportKey = (report: ReportReference): string =>
  JSON.stringify([report.stationId, report.lineId, report.directionId, report.timestamp]);

export function parseReportReference(value: unknown): ReportReference | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if (
    !('stationId' in value) ||
    typeof value.stationId !== 'string' ||
    !value.stationId ||
    !('timestamp' in value) ||
    typeof value.timestamp !== 'string' ||
    !Number.isFinite(Date.parse(value.timestamp)) ||
    !('lineId' in value) ||
    (value.lineId !== null && typeof value.lineId !== 'string') ||
    !('directionId' in value) ||
    (value.directionId !== null && typeof value.directionId !== 'string')
  )
    return undefined;
  return {
    stationId: value.stationId,
    lineId: value.lineId,
    directionId: value.directionId,
    timestamp: value.timestamp,
  };
}

type SegmentEdge = Pick<SegmentProperties, 'line' | 'from' | 'to'>;
type Graph = Map<string, Map<string, Set<string>>>;

function buildGraph(segments: readonly SegmentEdge[]): Graph {
  const graph: Graph = new Map();
  for (const { line, from, to } of segments) {
    if (from === to) continue;
    const stations = graph.get(line) ?? new Map<string, Set<string>>();
    graph.set(line, stations);
    for (const [a, b] of [
      [from, to],
      [to, from],
    ] satisfies [string, string][]) {
      const neighbors = stations.get(a) ?? new Set<string>();
      neighbors.add(b);
      stations.set(a, neighbors);
    }
  }
  return graph;
}

function shortestPaths(stations: Map<string, Set<string>> | undefined, from: string): Paths {
  const distance = new Map<string, number>();
  const ways = new Map<string, number>();
  if (!stations?.has(from)) return { distance, ways };
  distance.set(from, 0);
  ways.set(from, 1);
  const queue = [from];
  for (const station of queue) {
    const nextDistance = (distance.get(station) ?? 0) + 1;
    for (const next of stations.get(station) ?? []) {
      if (!distance.has(next)) {
        distance.set(next, nextDistance);
        ways.set(next, ways.get(station) ?? 1);
        queue.push(next);
      } else if (distance.get(next) === nextDistance) {
        ways.set(next, Math.min(2, (ways.get(next) ?? 0) + (ways.get(station) ?? 1)));
      }
    }
  }
  return { distance, ways };
}

function createTopology(
  lines: readonly Pick<Line, 'id' | 'isCircular'>[],
  segments: readonly SegmentEdge[],
) {
  const graph = buildGraph(segments);
  const circular = new Set(lines.filter((line) => line.isCircular).map((line) => line.id));
  const cache = new Map<string, Map<string, Paths>>();
  const paths = (line: string, from: string): Paths => {
    const origins = cache.get(line) ?? new Map<string, Paths>();
    cache.set(line, origins);
    const result = origins.get(from) ?? shortestPaths(graph.get(line), from);
    origins.set(from, result);
    return result;
  };
  return {
    isCircular: (line: string) => circular.has(line),
    distance: (line: string, from: string, to: string) =>
      paths(line, from).distance.get(to) ?? Infinity,
    unique: (line: string, from: string, to: string) => paths(line, from).ways.get(to) === 1,
  };
}

type Topology = ReturnType<typeof createTopology>;

type DirectionAgreement = Extract<MatchingReport, { kind: 'direction' }>['agreement'];

function isEligibleReport(report: Report): boolean {
  return !report.isPredicted && !report.optimisticId;
}

function isChronologicalPair(earlier: Report, later: Report): boolean {
  return Date.parse(earlier.timestamp) < Date.parse(later.timestamp);
}

export function isRecentMatchingReport(target: ReportReference, report: ReportReference): boolean {
  const gap = Math.abs(Date.parse(target.timestamp) - Date.parse(report.timestamp));
  return gap > 0 && gap <= 20 * 60_000;
}

function isSupportCurrentEnough(target: Report, report: Report, nowMs: number): boolean {
  return isReportLive(report, nowMs) || isRecentMatchingReport(target, report);
}

function isSameStationMatch(earlier: Report, later: Report): boolean {
  return (
    earlier.stationId === later.stationId &&
    (earlier.lineId === null || later.lineId === null || earlier.lineId === later.lineId)
  );
}

function isNearbyOnSameLine(earlier: Report, later: Report, topology: Topology): boolean {
  const line = earlier.lineId;
  if (line === null || line !== later.lineId || topology.isCircular(line)) return false;
  const hops = topology.distance(line, earlier.stationId, later.stationId);
  return hops >= 1 && hops <= 3 && topology.unique(line, earlier.stationId, later.stationId);
}

function directionLeadsToStation(
  earlier: Report,
  later: Report,
  direction: string,
  topology: Topology,
): boolean {
  const line = earlier.lineId;
  if (line === null) return false;
  return (
    topology.unique(line, earlier.stationId, direction) &&
    topology.distance(line, earlier.stationId, direction) ===
      topology.distance(line, earlier.stationId, later.stationId) +
        topology.distance(line, later.stationId, direction)
  );
}

function matchDirections(
  earlier: Report,
  later: Report,
  topology: Topology,
): DirectionAgreement | undefined {
  if (earlier.directionId === null) return 'unknown';
  if (!directionLeadsToStation(earlier, later, earlier.directionId, topology)) return undefined;
  if (later.directionId === null || later.directionId === later.stationId) return 'toward';
  return directionLeadsToStation(earlier, later, later.directionId, topology)
    ? 'matching'
    : 'toward';
}

function matchReportPair(
  target: Report,
  report: Report,
  topology: Topology,
  nowMs: number,
): MatchingReport | undefined {
  if (!isEligibleReport(report) || !isSupportCurrentEnough(target, report, nowMs)) return undefined;
  const [earlier, later] =
    Date.parse(target.timestamp) < Date.parse(report.timestamp)
      ? [target, report]
      : [report, target];
  if (!isChronologicalPair(earlier, later)) return undefined;
  if (isSameStationMatch(earlier, later)) return { kind: 'same_station', report };
  if (!isNearbyOnSameLine(earlier, later, topology)) return undefined;
  const agreement = matchDirections(earlier, later, topology);
  return agreement === undefined ? undefined : { kind: 'direction', agreement, report };
}

export function findMatchingReports(
  target: Report,
  reports: readonly Report[],
  lines: readonly Pick<Line, 'id' | 'isCircular'>[],
  segments: readonly SegmentEdge[],
  nowMs: number,
): MatchingReport[] {
  if (!isEligibleReport(target) || !isReportLive(target, nowMs)) return [];
  const topology = createTopology(lines, segments);
  const matches = new Map<string, MatchingReport>();
  for (const report of reports) {
    const key = reportKey(report);
    if (matches.has(key)) continue;
    const match = matchReportPair(target, report, topology, nowMs);
    if (match) matches.set(key, match);
  }
  return [...matches.values()].sort((a, b) => b.report.timestamp.localeCompare(a.report.timestamp));
}
