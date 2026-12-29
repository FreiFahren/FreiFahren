import type { FeatureCollection, LineString } from 'geojson';
import { Layer, Source } from 'react-map-gl/maplibre';

import { riskColor } from '@/api/risk';
import { useRisk } from '@/hooks/use-risk';

import { LineHitLayer } from './line-hit-layer';
import { STATIONS_BASE_LAYER_ID } from './StationsLayer';
import {
  LINE_OPACITY,
  LINE_WIDTH,
  type TypedSegmentProperties,
  useTypedSegments,
} from './line-style';

type RiskSegmentProperties = TypedSegmentProperties & { line_color: string; risk: number };

export function RiskLayer() {
  const segments = useTypedSegments();
  const { data: risk } = useRisk();

  const segmentsRisk = risk?.segments_risk;

  if (!segments) return null;

  const colored: FeatureCollection<LineString, RiskSegmentProperties> = {
    type: 'FeatureCollection',
    features: segments.features.map((feature) => {
      const score = segmentsRisk?.[String(feature.properties.id)]?.risk ?? 0;
      return {
        ...feature,
        properties: {
          ...feature.properties,
          risk: score,
          line_color: riskColor(score),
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
        layout={{
          'line-join': 'round',
          'line-cap': 'round',
          'line-sort-key': ['get', 'risk'],
        }}
        paint={{
          'line-color': ['get', 'line_color'],
          'line-width': LINE_WIDTH,
          'line-opacity': LINE_OPACITY,
        }}
      />
      <LineHitLayer source="risk-segments" />
    </Source>
  );
}
