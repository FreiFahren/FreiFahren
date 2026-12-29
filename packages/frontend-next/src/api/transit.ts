import { TRANSPORT_MODES } from '@freifahren/cities';
import { transitLinesSchema, type TransitLine } from '@freifahren/contracts/transit';
import { queryOptions, useQuery } from '@tanstack/react-query';
import type { Feature, FeatureCollection, LineString } from 'geojson';

import { distanceMeters } from '@/lib/geo';

import { fetchJson, HttpError } from './client';

type StationId = string;

type StationResponse = {
  name: string;
  coordinates: { latitude: number; longitude: number };
  lines: string[];
};

export type Station = StationResponse & { id: StationId };
export type Stations = Record<StationId, Station>;

export function compareLineOrder(
  a: Pick<Line, 'name' | 'transportMode'>,
  b: Pick<Line, 'name' | 'transportMode'>,
): number {
  return (
    TRANSPORT_MODES.indexOf(a.transportMode) - TRANSPORT_MODES.indexOf(b.transportMode) ||
    Number.parseInt(a.name.replace(/\D/g, ''), 10) -
      Number.parseInt(b.name.replace(/\D/g, ''), 10) ||
    a.name.localeCompare(b.name)
  );
}

export type Line = TransitLine;

export type SegmentProperties = {
  id: number;
  line: string;
  from: StationId;
  to: StationId;
  color: string;
};

export type Segment = Feature<LineString, SegmentProperties>;
export type Segments = FeatureCollection<LineString, SegmentProperties>;

/*
 * Transit reference data is edge-cached for 30 days, so we must force the
 * client (browser HTTP cache / native WebView cache) to revalidate rather than
 * blindly serve its stored copy: an id-changing reseed otherwise leaves a
 * client painting risk colours onto stale geometry until the cached entry
 * expires. `no-cache` revalidates with an If-None-Match — a cheap 304 when
 * unchanged, the fresh body (new ETag) right after a reseed.
 */
const REVALIDATE: RequestInit = { cache: 'no-cache' };

export async function fetchStations(): Promise<Stations> {
  const response = await fetchJson<Record<StationId, StationResponse>>(
    '/v0/transit/stations',
    REVALIDATE,
  );
  const stations: Stations = {};
  for (const [id, station] of Object.entries(response)) stations[id] = { ...station, id };
  return stations;
}

export const stationsQueryOptions = () => ({
  queryKey: ['transit', 'stations'] as const,
  queryFn: fetchStations,
});

class InvalidLineData extends Error {}

async function fetchLines(): Promise<Line[]> {
  const result = transitLinesSchema.safeParse(await fetchJson('/v0/transit/lines', REVALIDATE));
  if (result.success) return result.data;

  // A stale edge response can survive browser revalidation. Use a distinct, stable
  // cache key once, then let React Query keep any previously validated network.
  const fresh = transitLinesSchema.safeParse(
    await fetchJson('/v0/transit/lines?schema=2', { cache: 'no-store' }),
  );
  if (!fresh.success) throw new InvalidLineData('Invalid transit lines', { cause: fresh.error });
  return fresh.data;
}

export const linesQueryOptions = () => ({
  queryKey: ['transit', 'lines'] as const,
  queryFn: fetchLines,
  retry: (count: number, error: Error) => !(error instanceof InvalidLineData) && count < 3,
});

export const segmentsQueryOptions = () => ({
  queryKey: ['transit', 'segments'] as const,
  queryFn: () => fetchJson<Segments>('/v0/transit/segments', REVALIDATE),
});

export const useStations = () => useQuery(stationsQueryOptions());

export const useLines = () => useQuery(linesQueryOptions());

export const useSegments = () => useQuery(segmentsQueryOptions());

function closestStationId(
  stations: Stations,
  position: { lat: number; lng: number },
): string | null {
  let bestId: string | null = null;
  let bestDistance = Infinity;
  for (const station of Object.values(stations)) {
    const d = distanceMeters(
      position.lat,
      position.lng,
      station.coordinates.latitude,
      station.coordinates.longitude,
    );
    if (d < bestDistance) {
      bestDistance = d;
      bestId = station.id;
    }
  }
  return bestId;
}

export const stationDistanceQueryOptions = (fromStationId: string | null, toStationId: string) =>
  queryOptions({
    queryKey: ['transit', 'distance', fromStationId, toStationId],
    queryFn: () => {
      const params = new URLSearchParams({ from: fromStationId!, to: toStationId });
      return fetchJson<{ distance: number }>(`/v0/transit/distance?${params.toString()}`).then(
        (data) => data.distance,
      );
    },
    // A disconnected station pair cannot become reachable by repeating the same lookup.
    retry: (count, error) => !(error instanceof HttpError && error.status === 422) && count < 3,
    enabled: fromStationId !== null && toStationId.length > 0,
  });

export const useStationDistance = (
  toStationId: string,
  position: { lat: number; lng: number } | null,
) => {
  const { data: stations } = useStations();
  const fromStationId = position && stations ? closestStationId(stations, position) : null;
  return useQuery(stationDistanceQueryOptions(fromStationId, toStationId));
};
