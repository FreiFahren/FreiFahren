import { type ReactNode, useState } from 'react';

import { compareLineOrder, type Line, type Station, useLines, useStations } from '@/api/transit';
import { termini } from '@/lib/line-variants';
import { distinctLines, linesAtStation, linesForMode } from '@/lib/transport-modes';

import {
  type LineFilter,
  ReportSelectionContext,
  type ReportSelectionContextValue,
} from './ReportSelection.context';

type StationMap = Record<string, Station> | undefined;

function stationsById(ids: string[], stations: StationMap) {
  return [...new Set(ids)].map((id) => stations?.[id]).filter((station) => station !== undefined);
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
  initialLineKey = null,
}: {
  children: ReactNode;
  initialStationId?: string | null;
  initialLineKey?: string | null;
}) {
  const [lineKey, setLineKey] = useState<string | null>(null);
  const [lineFilter, setLineFilter] = useState<LineFilter>('all');
  const [stationId, setStationId] = useState<string | null>(initialStationId);
  const [stationQuery, setStationQuery] = useState('');
  const [directionStationIdState, setDirectionStationId] = useState<string | null>(null);

  const { data: lines } = useLines();
  const { data: stations } = useStations();

  const modeLines = linesForMode(lines, lineFilter);
  const selectLine = (key: string | null) => {
    setLineKey(key);
    setDirectionStationId(null);
    if (key) setLineFilter(lines?.find((line) => line.key === key)?.transportMode ?? 'all');
  };

  // Clearing the station also clears the chosen line so the user starts fresh.
  const selectStation = (id: string | null) => {
    setStationId(id);
    setDirectionStationId(null);
    if (id === null) {
      setLineKey(null);
      return;
    }
    // A station served by a single line: pick that line so the user can skip the line step.
    const served = linesAtStation(stations?.[id], lines);
    if (served.length === 1) selectLine(served[0].key);
  };

  // Apply the single-line shortcut to a prefilled station once transit data is available.
  const [appliedInitialStationId, setAppliedInitialStationId] = useState<string | null>(null);
  if (
    initialStationId &&
    !initialLineKey &&
    lines &&
    stations &&
    appliedInitialStationId !== initialStationId
  ) {
    setAppliedInitialStationId(initialStationId);
    selectStation(initialStationId);
  }

  const [appliedInitialLineKey, setAppliedInitialLineKey] = useState<string | null>(null);
  if (initialLineKey && lines && appliedInitialLineKey !== initialLineKey) {
    setAppliedInitialLineKey(initialLineKey);
    const initialLine = lines.find((line) => line.key === initialLineKey);
    if (initialLine) {
      setLineKey(initialLine.key);
      setLineFilter(initialLine.transportMode);
    }
  }

  const derivedStation = stationId ? stations?.[stationId] : undefined;
  const served = linesAtStation(derivedStation, lines);
  const activeLineKey = lineKey ?? (served.length === 1 ? served[0].key : null);
  const variants = modeLines.filter((line) => line.key === activeLineKey);
  const visibleLines = (
    derivedStation ? linesForMode(served, lineFilter) : distinctLines(modeLines)
  ).sort(compareLineOrder);
  let visibleStations: Station[];
  if (derivedStation) visibleStations = [derivedStation];
  else if (lineKey)
    visibleStations = stationsById(
      variants.flatMap((line) => line.stations),
      stations,
    );
  else visibleStations = stationsByMode(modeLines, stations, lineFilter);

  // Only branches through this stop contribute endpoints. Rings have no termini.
  const endpoints =
    derivedStation && !variants.some((line) => line.isCircular)
      ? variants.filter((line) => line.stations.includes(derivedStation.id)).flatMap(termini)
      : [];
  const directionOptions = stationsById(endpoints, stations);
  // Listing the directions of every line at a busy stop would push the form far below the fold
  // on small phones, so without a line the picker only says where its directions come from.
  const directionNeedsLine =
    derivedStation !== undefined &&
    activeLineKey === null &&
    visibleLines.some(
      (line) => !modeLines.some((variant) => variant.key === line.key && variant.isCircular),
    );

  const directionStationId = directionOptions.some((s) => s.id === directionStationIdState)
    ? directionStationIdState
    : null;

  const stationForSubmit = () => {
    if (stationId === null) return null;
    return { stationId, lineKey: activeLineKey, directionStationId };
  };

  const value: ReportSelectionContextValue = {
    lineKey,
    activeLineKey,
    lineFilter,
    stationId,
    stationQuery,
    directionStationId,
    selectLine,
    setLineFilter: (filter) => {
      if (lineKey && !linesForMode(lines, filter).some((line) => line.key === lineKey))
        selectLine(null);
      setLineFilter(filter);
    },
    selectStation,
    setStationQuery,
    selectDirection: setDirectionStationId,
    stationForSubmit,
    visibleLines,
    visibleStations,
    directionOptions,
    directionNeedsLine,
  };

  return <ReportSelectionContext value={value}>{children}</ReportSelectionContext>;
}
