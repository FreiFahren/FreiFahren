import type {
  DataDrivenPropertyValueSpecification,
  ExpressionSpecification,
} from '@maplibre/maplibre-gl-style-spec';
import type { FeatureCollection, LineString, Point } from 'geojson';

import { useReports } from '@/api/reports';
import {
  type Line,
  type SegmentProperties,
  useLines,
  useSegments,
  useStations,
} from '@/api/transit';
import { currentCity } from '@/lib/city';
import { availableTransportModes } from '@/lib/transport-modes';

import { stationLabel, type StationLabel } from './station-labels';

// Per-segment tier flags read by the paint expressions below. `reported` (an active report on the
// line) forces it visible and heavier so a report marker never floats over a hidden line.
export type TypedSegmentProperties = SegmentProperties & {
  secondary: boolean;
  reported: boolean;
};
export type TypedSegments = FeatureCollection<LineString, TypedSegmentProperties>;

// Keep rapid transit prominent. In a surface-only selection the first mode in picker
// order takes its place, so the last mode left is always fully visible and tappable.
export function secondaryModesOf(lines: Line[]) {
  const modes = availableTransportModes(lines);
  const surface = modes.filter((mode) => mode === 'tram' || mode === 'bus');
  return new Set<string>(surface.length === modes.length ? surface.slice(1) : surface);
}

/** Line and station ids with an active report, from the same last-hour window as the markers. */
function useReportedIds(): { lines: Set<string>; stations: Set<string> } {
  const { data: reports } = useReports({ mode: 'live' });
  const lines = new Set<string>();
  const stations = new Set<string>();
  if (reports)
    for (const report of reports) {
      stations.add(report.stationId);
      if (report.lineId) lines.add(report.lineId);
    }
  return { lines, stations };
}

export function useMapLineVisibility() {
  const { data: lines = [] } = useLines();
  const { data: segments } = useSegments();
  if (!segments) return undefined;
  return { lines, segments, secondaryModes: secondaryModesOf(lines) };
}

/** Segments tagged with their tier flags for the line layers; `undefined` until segments load. */
export function useTypedSegments(): TypedSegments | undefined {
  const visible = useMapLineVisibility();
  const reported = useReportedIds();
  if (!visible) return undefined;

  const { secondaryModes } = visible;
  const modeById = new Map(visible.lines.map((line) => [line.id, line.transportMode]));
  return {
    ...visible.segments,
    features: visible.segments.features.map((feature) => ({
      ...feature,
      properties: {
        ...feature.properties,
        secondary: secondaryModes.has(modeById.get(feature.properties.line) ?? ''),
        reported: reported.lines.has(feature.properties.line),
      },
    })),
  };
}

// Per-station flags for the fade: `trunk` = serves a non-secondary line; `reported` = has a report.
// Either keeps the dot, and its tap target, visible.
export type StationPointProps = {
  id: string;
  name: string;
  trunk: boolean;
  reported: boolean;
} & Pick<StationLabel, 'labelTier' | 'labelSortKey'>;

/** Station points tagged for the fade; `undefined` until stations load. */
export function useTrunkStationsGeoJSON(): FeatureCollection<Point, StationPointProps> | undefined {
  const { data: stations } = useStations();
  const { data: lines } = useLines();
  const reported = useReportedIds();

  if (!stations) return undefined;

  const visible = lines ?? [];
  const secondaryModes = secondaryModesOf(visible);
  const trunkNameById = new Map<string, string>();
  for (const line of visible)
    if (!secondaryModes.has(line.transportMode)) trunkNameById.set(line.id, line.name);

  const features: FeatureCollection<Point, StationPointProps>['features'] = [];
  for (const station of Object.values(stations)) {
    const lineIds = station.lines;
    const { trunkLineCount, labelTier, labelSortKey } = stationLabel(lineIds, trunkNameById);
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [station.coordinates.longitude, station.coordinates.latitude],
      },
      properties: {
        id: station.id,
        name: station.name,
        trunk: !lines || trunkLineCount > 0,
        reported: reported.stations.has(station.id),
        labelTier,
        labelSortKey,
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

// The secondary tier is drawn faintly (SECONDARY_MIN_OPACITY) from the city's overview zoom and
// ramps to full strength one-and-a-half levels in, so a small zoom-in surfaces trams/buses — the
// discoverability lever. Anchored to the initial zoom so the faint hint shows on first paint in any
// city. Stations reveal on the same ramp (but from hidden, since faint dots would just clutter).
const SECONDARY_FADE_START = currentCity.map.zoom;
const SECONDARY_FADE_END = SECONDARY_FADE_START + 1.5;

// Faint overview opacity for the secondary tier — enough to hint coverage, not enough to compete
// with the trunk network. A teaser that invites zooming; full legibility is at _END. Tune here.
const SECONDARY_MIN_OPACITY = 0.2;

// Line-name badges follow the same tiers: rapid transit is named half a level into the overview,
// once its lines have room for a badge, and the surface tier when it has fully faded in.
export const TRUNK_LABEL_MIN_ZOOM = SECONDARY_FADE_START + 0.5;
export const SECONDARY_LABEL_MIN_ZOOM = SECONDARY_FADE_END;

// Station names come in three steps, each well after the dots and line badges it joins, so a zoom
// level only ever adds a handful of names: interchanges first, then the rest of the trunk network,
// then surface stops once the map is close enough to tell neighbouring stops apart.
const INTERCHANGE_NAME_MIN_ZOOM = SECONDARY_FADE_START + 1.5;
// Whole levels: a filter is evaluated per tile, so it only ever sees integer zooms.
const TRUNK_NAME_MIN_ZOOM = Math.ceil(SECONDARY_FADE_START) + 3;
const SURFACE_NAME_MIN_ZOOM = Math.ceil(SECONDARY_FADE_START) + 5;
export const STATION_NAME_MIN_ZOOM = INTERCHANGE_NAME_MIN_ZOOM;

// `zoom` has to be the input of a top-level `step`. The selected station is left out: it has a
// layer of its own, and a second name would land on the other side of its dot.
export function stationNameFilter(selectedId: string): ExpressionSpecification {
  const upToTier = (tier: number): ExpressionSpecification => [
    'all',
    ['!=', ['get', 'id'], selectedId],
    ['<=', ['get', 'labelTier'], tier],
  ];
  return [
    'step',
    ['zoom'],
    upToTier(0),
    TRUNK_NAME_MIN_ZOOM,
    upToTier(1),
    SURFACE_NAME_MIN_ZOOM,
    upToTier(2),
  ];
}

// Zoom at which the secondary tier is fully shown — the point a user has "discovered" it. Exported
// so discovery analytics track the same threshold the rendering uses.
export const SECONDARY_REVEAL_ZOOM = SECONDARY_FADE_END;

// `zoom` must be the top-level input to `interpolate`, so the trunk/selected/reported override
// lives in the per-stop value rather than wrapping the interpolate in a `case`.
export function stationOpacity(selectedId: string): ExpressionSpecification {
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    SECONDARY_FADE_START,
    [
      'case',
      ['==', ['get', 'id'], selectedId],
      1,
      ['any', ['get', 'trunk'], ['get', 'reported']],
      1,
      0,
    ],
    SECONDARY_FADE_END,
    1,
  ];
}

// Tap target tracks the fade, so a tap on the empty overview never selects an invisible station.
export function stationHitRadius(selectedId: string): ExpressionSpecification {
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    SECONDARY_FADE_START,
    [
      'case',
      ['==', ['get', 'id'], selectedId],
      12,
      ['any', ['get', 'trunk'], ['get', 'reported']],
      12,
      0,
    ],
    SECONDARY_FADE_END,
    12,
  ];
}

// Lines are thin, so their tap target is a wider invisible band. Like the stations' target it tracks
// the fade: a faint secondary line at the overview isn't tappable, or a tap there would hit a dozen
// tram and bus lines at once.
const LINE_HIT_WIDTH_PX = 20;
export const LINE_HIT_WIDTH: DataDrivenPropertyValueSpecification<number> = [
  'interpolate',
  ['linear'],
  ['zoom'],
  SECONDARY_FADE_START,
  ['case', ['any', ['get', 'reported'], ['!', ['get', 'secondary']]], LINE_HIT_WIDTH_PX, 0],
  SECONDARY_FADE_END,
  LINE_HIT_WIDTH_PX,
];

export const LINE_OPACITY: DataDrivenPropertyValueSpecification<number> = [
  'interpolate',
  ['linear'],
  ['zoom'],
  SECONDARY_FADE_START,
  ['case', ['get', 'reported'], 1, ['case', ['get', 'secondary'], SECONDARY_MIN_OPACITY, 1]],
  SECONDARY_FADE_END,
  ['case', ['get', 'reported'], 1, ['case', ['get', 'secondary'], 0.85, 1]],
];

// Trunk (and reported) lines draw heavier than secondary lines, and everything thickens with zoom.
export const LINE_WIDTH: DataDrivenPropertyValueSpecification<number> = [
  'interpolate',
  ['linear'],
  ['zoom'],
  10,
  ['case', ['any', ['get', 'reported'], ['!', ['get', 'secondary']]], 1.4, 0.6],
  13,
  ['case', ['any', ['get', 'reported'], ['!', ['get', 'secondary']]], 2.8, 1.4],
  16,
  ['case', ['any', ['get', 'reported'], ['!', ['get', 'secondary']]], 5, 3],
];
