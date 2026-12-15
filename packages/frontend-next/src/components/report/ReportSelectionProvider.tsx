import { type ReactNode, useState } from 'react';

import {
  compareLineOrder,
  type Line,
  resolveStationLineNames,
  type Station,
  useLines,
  useStations,
} from '@/api/transit';
import { distinctLines, linesForMode, modeForLine } from '@/lib/transport-modes';

import {
  type LineFilter,
  ReportSelectionContext,
  type ReportSelectionContextValue,
} from './ReportSelection.context';

type StationMap = Record<string, Station> | undefined;

// Every variant of the line, in stored order, deduplicated across direction variants.
function stationsAlongLine(lines: Line[] | undefined, stations: StationMap, lineName: string) {
  const seen = new Set<string>();
  const ordered: Station[] = [];
  for (const line of lines ?? []) {
    if (line.name !== lineName) continue;
    for (const id of line.stations) {
      if (seen.has(id)) continue;
      seen.add(id);
      const station = stations?.[id];
      if (station) ordered.push(station);
    }
  }
  return ordered;
}

function stationsByMode(lines: Line[], stations: StationMap, lineFilter: LineFilter) {
  const ids = new Set(lines.map((line) => line.id));
  return Object.values(stations ?? {})
    .filter((station) => lineFilter === 'all' || station.lines.some((id) => ids.has(id)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function ReportSelectionProvider({
  children,
  initialStationId = null,
  initialLineName = null,
}: {
  children: ReactNode;
  initialStationId?: string | null;
  initialLineName?: string | null;
}) {
  const [lineName, setLineName] = useState<string | null>(null);
  const [lineFilter, setLineFilter] = useState<LineFilter>('all');
  const [stationId, setStationId] = useState<string | null>(initialStationId);
  const [stationQuery, setStationQuery] = useState('');
  const [directionStationIdState, setDirectionStationId] = useState<string | null>(null);

  const { data: lines } = useLines();
  const { data: stations } = useStations();

  const modeLines = linesForMode(lines, lineFilter);
  const selectLine = (name: string | null) => {
    setLineName(name);
    setDirectionStationId(null);
    if (name) setLineFilter(modeForLine(modeLines, name, stationId));
  };

  // Clearing the station also clears the chosen line so the user starts fresh.
  const selectStation = (id: string | null) => {
    setStationId(id);
    setDirectionStationId(null);
    if (id === null) {
      setLineName(null);
      return;
    }
    // A station served by a single line: pick that line so the user can skip the line step.
    const names = resolveStationLineNames(stations?.[id]?.lines ?? [], lines);
    if (names.length === 1) {
      setLineName(names[0]);
      setLineFilter(modeForLine(lines ?? [], names[0], id));
    }
  };

  const selectDirection = (id: string | null) => {
    setDirectionStationId(id);
  };

  // Apply the single-line shortcut to a prefilled station once transit data is available.
  const [appliedInitialStationId, setAppliedInitialStationId] = useState<string | null>(null);
  if (
    initialStationId &&
    !initialLineName &&
    lines &&
    stations &&
    appliedInitialStationId !== initialStationId
  ) {
    setAppliedInitialStationId(initialStationId);
    const names = resolveStationLineNames(stations[initialStationId]?.lines ?? [], lines);
    if (names.length === 1) {
      setLineName(names[0]);
      setLineFilter(modeForLine(lines ?? [], names[0], initialStationId));
    }
  }

  const [appliedInitialLineName, setAppliedInitialLineName] = useState<string | null>(null);
  if (initialLineName && lines && appliedInitialLineName !== initialLineName) {
    setAppliedInitialLineName(initialLineName);
    const initialLine = lines.find((line) => line.name === initialLineName);
    if (initialLine) {
      setLineName(initialLine.name);
      setLineFilter(modeForLine(lines, initialLine.name, initialStationId));
    }
  }

  const matchPool = lineName
    ? stationsAlongLine(modeLines, stations, lineName)
    : stationsByMode(modeLines, stations, lineFilter);

  const derivedStation = stationId ? stations?.[stationId] : undefined;
  const visibleStations = derivedStation ? [derivedStation] : matchPool;

  const derivedLineNames = derivedStation
    ? resolveStationLineNames(derivedStation.lines, lines)
    : null;
  const visibleLines = distinctLines(
    derivedStation ? modeLines.filter((line) => derivedStation.lines.includes(line.id)) : modeLines,
  ).sort(compareLineOrder);
  const activeLineName = lineName ?? (derivedLineNames?.length === 1 ? derivedLineNames[0] : null);

  // Circular lines (e.g. the Ringbahn) loop back on themselves, so picking a terminus as a
  // "direction" is meaningless — leave directionOptions empty so the picker is skipped entirely.
  const selectedLineIsCircular =
    activeLineName !== null && modeLines.some((l) => l.name === activeLineName && l.isCircular);

  // Direction picker exposes every endpoint reachable from the selected station along the
  // chosen line. If the station sits on a single variant we get the two termini of that variant;
  // if it sits on multiple variants (e.g. a branching trunk) we surface every endpoint across
  // those variants, deduplicated. The variant a chosen endpoint belongs to can be resolved at
  // submit time from (lineName, stationId, directionStationId).
  const directionOptions: Station[] = [];
  if (activeLineName && derivedStation && !selectedLineIsCircular) {
    const seen = new Set<string>();
    for (const variant of modeLines) {
      if (variant.name !== activeLineName) continue;
      if (!variant.stations.includes(derivedStation.id)) continue;
      if (variant.stations.length < 2) continue;
      const endpointIds = [variant.stations[0], variant.stations[variant.stations.length - 1]];
      for (const id of endpointIds) {
        if (seen.has(id)) continue;
        const endpoint = stations?.[id];
        if (!endpoint) continue;
        seen.add(id);
        directionOptions.push(endpoint);
      }
    }
  }

  const directionStationId = directionOptions.some((s) => s.id === directionStationIdState)
    ? directionStationIdState
    : null;

  const stationForSubmit = () => {
    if (stationId === null) return null;
    return { stationId, lineName: activeLineName, directionStationId };
  };

  const value: ReportSelectionContextValue = {
    lineName,
    activeLineName,
    lineFilter,
    stationId,
    stationQuery,
    directionStationId,
    selectLine,
    setLineFilter: (filter) => {
      if (lineName && !linesForMode(lines, filter).some((line) => line.name === lineName))
        selectLine(null);
      setLineFilter(filter);
    },
    selectStation,
    setStationQuery,
    selectDirection,
    stationForSubmit,
    visibleLines,
    visibleStations,
    directionOptions,
  };

  return <ReportSelectionContext value={value}>{children}</ReportSelectionContext>;
}
