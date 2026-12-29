import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { expect, it, vi } from 'vitest';

import { RISK_COLORS } from '@/api/risk';
import { RiskLayer } from '@/components/map/RiskLayer';

vi.mock('@/api/client', () => ({ fetchJson: vi.fn() }));
vi.mock('@/components/map/StationsLayer', () => ({ STATIONS_BASE_LAYER_ID: 'stations-circle' }));
vi.mock('@/components/map/line-style', () => ({
  LINE_WIDTH: 2,
  LINE_OPACITY: 1,
  useTypedSegments: () => ({
    features: [1, 2, 3].map((id) => ({
      properties: { id },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    })),
  }),
}));
vi.mock('@/hooks/use-risk', () => ({
  useRisk: () => ({ data: { segments_risk: scores } }),
}));

let scores: Record<string, { risk: number }>;

it.each([1, 3])('draws the riskiest shared segment last when it is segment %i', (id) => {
  scores = { [id]: { risk: 1 }, 2: { risk: 0.4 } };
  const { data, children } = RiskLayer()!.props;
  const { layout } = children[0].props;
  const key = createExpression(layout['line-sort-key'] ?? 0);
  if (key.result === 'error') throw new Error(JSON.stringify(key.value));

  const order: { color: unknown; key: number }[] = data.features.map(
    ({ properties }: { properties: Record<string, unknown> }) => ({
      color: properties.line_color,
      key: key.value.evaluate({ zoom: 12 }, { type: 'LineString', properties }),
    }),
  );
  expect(order.sort((a, b) => a.key - b.key).map((segment) => segment.color)).toEqual([
    RISK_COLORS.clear,
    RISK_COLORS.moderate,
    RISK_COLORS.severe,
  ]);
});
