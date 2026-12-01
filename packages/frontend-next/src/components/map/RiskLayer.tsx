import type { FeatureCollection, LineString } from 'geojson';
import { useEffect } from 'react';
import { Layer, Source } from 'react-map-gl/maplibre';

import { riskColor } from '@/api/risk';
import { useRisk } from '@/hooks/use-risk';
import { track } from '@/lib/analytics';
import { FEATURE_FLAGS, useFeatureFlag } from '@/lib/feature-flags';
import { linesNotYetTrackedThisHour } from '@/lib/historical-risk-tracking';

import { LineHitLayer } from './line-hit-layer';
import { STATIONS_BASE_LAYER_ID } from './StationsLayer';
import {
  LINE_OPACITY,
  LINE_WIDTH,
  type TypedSegmentProperties,
  useTypedSegments,
} from './line-style';

/*
 * MapLibre only accepts a zoom expression as the input of the outermost interpolate, so the fade is
 * applied to each stop value instead of wrapping LINE_OPACITY.
 */
const HISTORICAL_LINE_OPACITY = (LINE_OPACITY as unknown[]).map((part, index) =>
  index > 3 && index % 2 === 0 ? ['*', 0.6, part] : part,
) as typeof LINE_OPACITY;

const HOUR_CHECK_INTERVAL_MS = 60 * 1000;

type RiskSegmentProperties = TypedSegmentProperties & {
  line_color: string;
  historical?: boolean;
};

export function RiskLayer() {
  const segments = useTypedSegments();
  const { data: risk, isFetchedAfterMount, isPlaceholderData } = useRisk();
  const historicalEnabled = useFeatureFlag(FEATURE_FLAGS.historicalRisk);

  const segmentsRisk = risk?.segments_risk;
  // Cached or placeholder data may be from an earlier visit, so only a response fetched now counts.
  const historicalLinesKey =
    historicalEnabled && segments && segmentsRisk && isFetchedAfterMount && !isPlaceholderData
      ? [
          ...new Set(
            segments.features
              .filter((feature) => segmentsRisk[String(feature.properties.id)]?.historical === true)
              .map((feature) => feature.properties.line),
          ),
        ]
          .sort()
          .join(',')
      : '';

  /*
   * Accuracy is measured per line and hour, so each line is reported once in every hour it stays on
   * screen. A hidden tab doesn't count as shown.
   */
  useEffect(() => {
    if (historicalLinesKey === '') return;
    const trackThisHour = () => {
      if (document.visibilityState !== 'visible') return;
      const lines = linesNotYetTrackedThisHour(historicalLinesKey.split(','));
      if (lines.length > 0) track('historical_risk_shown', { line_ids: lines });
    };
    trackThisHour();
    const timer = window.setInterval(trackThisHour, HOUR_CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [historicalLinesKey]);

  if (!segments) return null;

  const colored: FeatureCollection<LineString, RiskSegmentProperties> = {
    type: 'FeatureCollection',
    features: segments.features.map((feature) => {
      const entry = segmentsRisk?.[String(feature.properties.id)];
      const historical = historicalEnabled && entry?.historical === true;
      return {
        ...feature,
        properties: {
          ...feature.properties,
          line_color: riskColor(entry?.risk),
          ...(historical ? { historical: true } : {}),
        },
      };
    }),
  };

  return (
    <Source id="risk-segments" type="geojson" data={colored}>
      <Layer
        id="risk-segments-line"
        type="line"
        beforeId={STATIONS_BASE_LAYER_ID}
        {...(historicalEnabled ? { filter: ['!=', ['get', 'historical'], true] } : {})}
        layout={{ 'line-join': 'round', 'line-cap': 'round' }}
        paint={{
          'line-color': ['get', 'line_color'],
          'line-width': LINE_WIDTH,
          'line-opacity': LINE_OPACITY,
        }}
      />
      {historicalEnabled && (
        <Layer
          id="risk-segments-historical"
          type="line"
          beforeId={STATIONS_BASE_LAYER_ID}
          filter={['==', ['get', 'historical'], true]}
          layout={{ 'line-join': 'round', 'line-cap': 'butt' }}
          paint={{
            'line-color': ['get', 'line_color'],
            'line-width': LINE_WIDTH,
            'line-opacity': HISTORICAL_LINE_OPACITY,
            'line-dasharray': [2, 2],
          }}
        />
      )}
      <LineHitLayer source="risk-segments" />
    </Source>
  );
}
