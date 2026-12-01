import { fetchJson } from './client';

export type SegmentRisk = { risk: number; historical?: boolean };
export type RiskData = { segments_risk: Record<string, SegmentRisk> };

export const RISK_COLORS = {
  clear: '#13C184',
  moderate: '#FACB3F',
  high: '#F05044',
  severe: '#A92725',
} as const;

export type RiskLevel = keyof typeof RISK_COLORS;

export const riskLevel = (risk: number): RiskLevel => {
  if (risk <= 0.2) return 'clear';
  if (risk <= 0.5) return 'moderate';
  if (risk <= 0.9) return 'high';
  return 'severe';
};

export const riskColor = (risk: number | undefined): string => RISK_COLORS[riskLevel(risk ?? 0)];

export const riskQueryOptions = (historical = false) =>
  ({
    queryKey: historical ? (['risk', 'historical'] as const) : (['risk'] as const),
    queryFn: () => fetchJson<RiskData>(historical ? '/v0/risk?historical=1' : '/v0/risk'),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    // PWA cold-start freshness is handled once by invalidating on cache restore (see `main.tsx`);
    // `refetchOnReconnect` still refreshes risk when the network comes back.
    refetchOnReconnect: true,
    staleTime: 30_000,
  }) as const;
