import 'maplibre-gl/dist/maplibre-gl.css';
import './Map.css';

import { basemapBounds } from '@freifahren/cities';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import { useEffect, useRef, useState } from 'react';
import { Map as MapGL, type ViewStateChangeEvent } from 'react-map-gl/maplibre';

// Register the `pmtiles://` protocol so MapLibre can range-read the static PMTiles basemap archive
// directly from R2 (see packages/tile-server). This runs once when the lazy map chunk loads, before
// the map mounts. The shared instance lets the Capacitor offline path register a locally-cached
// archive on it (see prepareOfflineBasemap).
const pmtilesProtocol = new Protocol();
maplibregl.addProtocol('pmtiles', pmtilesProtocol.tile);

import { useRisk } from '@/hooks/use-risk';
import { useSegments } from '@/api/transit';
import { track } from '@/lib/analytics';
import { currentCity } from '@/lib/city';

import { LINES_HIT_LAYER_IDS } from './line-hit-layer';
import { LineLabelsLayer } from './line-labels-layer';
import { LineLayer } from './LineLayer';
import { SECONDARY_REVEAL_ZOOM } from './line-style';
import { MapCameraController } from './MapCameraController';
import { ReportsLayer } from './ReportsLayer';
import { RiskLayer } from './RiskLayer';
import { STATIONS_LAYER_ID, StationsLayer } from './StationsLayer';
import { UserLocationControl } from './UserLocationControl';
import { REPORTS_HIT_LAYER_ID } from '../../hooks/useReportsLayer';
import { useRiskLayer } from '../../hooks/useRiskLayer';
import { useStationSelection } from '../../hooks/useStationSelection';

const MAP_STYLE_URL = import.meta.env.VITE_TILES_BASE_URL
  ? `${import.meta.env.VITE_TILES_BASE_URL}/styles/${currentCity.slug}.json`
  : currentCity.map.styleUrl;

const INITIAL_VIEW = {
  longitude: currentCity.map.center[0],
  latitude: currentCity.map.center[1],
  zoom: currentCity.map.zoom,
};

// Keep the city in view: stop users from zooming out past the metro-area level.
const MIN_ZOOM = 10;

// The basemap archive ends at these bounds, so the camera stays inside them: beyond is only the
// empty background. On a viewport larger than the bounds this also raises the minimum zoom.
const MAX_BOUNDS = basemapBounds(currentCity.map);

// Cap render resolution at 2x: iPhones report devicePixelRatio 3 (~9x the CSS pixels), the dominant
// GPU/CPU cost and the first thing iOS Low Power Mode throttles. 2x stays crisp but ~halves the work.
const MAX_PIXEL_RATIO = 2;
const PIXEL_RATIO = Math.min(
  typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
  MAX_PIXEL_RATIO,
);

export function MapView() {
  const { selectedStation, handleMapClick, handleMapTouchStart, handleMapDragStart } =
    useStationSelection();
  const { visible: riskVisible } = useRiskLayer();
  const [baseMapReady, setBaseMapReady] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => setBaseMapReady(true), 1500);
    return () => window.clearTimeout(id);
  }, []);

  // Fire once per session the first time the user zooms in far enough to reveal the secondary
  // (tram/bus) tier. The map is persistent, so this ref spans the whole session; sessions that
  // never fire it never surfaced those lines (see the discoverability analysis).
  const secondaryRevealedRef = useRef(false);
  const trackSecondaryReveal = (e: ViewStateChangeEvent) => {
    if (secondaryRevealedRef.current || e.viewState.zoom < SECONDARY_REVEAL_ZOOM) return;
    secondaryRevealedRef.current = true;
    track('secondary_lines_revealed', { zoom: Math.round(e.viewState.zoom * 10) / 10 });
  };

  // On web the style is just the URL (MapLibre fetches it, and the SW + immutable HTTP cache handle
  // offline). The Capacitor build has no service worker, so it resolves the style + a locally-cached
  // PMTiles archive itself; we hold the map until that's ready to avoid a network-style first paint.
  const [mapStyle, setMapStyle] = useState<string | StyleSpecification | null>(
    __CAPACITOR__ ? null : MAP_STYLE_URL,
  );
  useEffect(() => {
    if (!__CAPACITOR__) return;
    let cancelled = false;
    void import('@/lib/offline-basemap')
      .then(({ prepareOfflineBasemap }) => prepareOfflineBasemap(MAP_STYLE_URL, pmtilesProtocol))
      .then((style) => {
        if (!cancelled) setMapStyle(style);
      })
      .catch(() => {
        if (!cancelled) setMapStyle(MAP_STYLE_URL);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch the overlay data now — in parallel with the base-map style and tiles — even though we
  // hold off *rendering* the overlays until the base map has painted (below). The fetches must
  // not wait for the layers to mount, or the lines/reports would visibly lag the map. (Stations
  // and reports are already warmed by useStationSelection; this covers the segments/risk data.)
  useSegments();
  useRisk();

  // Capacitor only: the offline basemap resolves async, so hold the container until it's ready. On
  // web mapStyle is the URL synchronously, so this branch never runs.
  if (!mapStyle) return <div className="fixed inset-0" />;

  return (
    <div className="fixed inset-0">
      <MapGL
        // Retain MapLibre v5's WebGL1 fallback when upgrading: older mobile GPUs may lack WebGL2
        // even when their browser supports the rest of the app. Do not force contextType: 'webgl2'.
        initialViewState={INITIAL_VIEW}
        minZoom={MIN_ZOOM}
        maxBounds={MAX_BOUNDS}
        mapStyle={mapStyle}
        pixelRatio={PIXEL_RATIO}
        // 0 disables MapLibre's label cross-fade, which otherwise re-renders frames after every
        // pan/zoom and tile load — needless CPU churn on a dense transit map.
        fadeDuration={0}
        attributionControl={{ compact: true }}
        interactiveLayerIds={[REPORTS_HIT_LAYER_ID, STATIONS_LAYER_ID, ...LINES_HIT_LAYER_IDS]}
        onClick={handleMapClick}
        onTouchStart={handleMapTouchStart}
        onDragStart={handleMapDragStart}
        onZoomEnd={trackSecondaryReveal}
        // Let the base map render its first frame before we add the GeoJSON sources and the
        // report markers, so that overlay setup doesn't compete with the heaviest part of map
        // init. The map is persistent, so this fires once per session.
        onLoad={() => setBaseMapReady(true)}
        onIdle={() => setBaseMapReady(true)}
        // The style is baked and version-pinned by the tile-server, so re-validating its 89 layers
        // against the spec on every load is wasted main-thread work at the most contended moment
        // (and lets maplibre tree-shake the validator out). See maplibre MapOptions.validateStyle.
        validateStyle={false}
        // App is city-wide, so no world copies are visible.
        renderWorldCopies={false}
      >
        {baseMapReady && (
          <>
            <StationsLayer selectedStation={selectedStation} />
            {riskVisible ? <RiskLayer /> : <LineLayer />}
            <LineLabelsLayer />
            <ReportsLayer />
            <UserLocationControl />
            <MapCameraController />
          </>
        )}
      </MapGL>
    </div>
  );
}
