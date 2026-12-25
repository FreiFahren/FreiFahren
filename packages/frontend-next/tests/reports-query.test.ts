// @vitest-environment happy-dom
vi.mock('../src/lib/analytics', () => ({ track: vi.fn() }));
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

const requests: URL[] = [];
let stationFixture: (typeof observation)[] | undefined;
const failures = { enabled: false };
const observation = {
  stationId: 'station',
  lineId: null,
  directionId: null,
  timestamp: '2024-01-15T22:32:00.000Z',
  expiresAt: '2024-01-15T23:15:00.000Z',
  isPredicted: false,
};
const prediction = { ...observation, expiresAt: null, isPredicted: true };

vi.mock('../src/api/client', () => ({
  API_URL: 'https://api.test',
  fetchJson: async (path: string) => {
    const url = new URL(path, 'https://api.test');
    requests.push(url);
    if (failures.enabled) throw new Error('Offline');
    if (url.pathname === '/v0/reports/station' && stationFixture) return stationFixture;
    return url.searchParams.get('mode') === 'live' ? [observation, prediction] : [observation];
  },
}));
vi.mock('../src/lib/city', () => ({ currentCitySlug: 'berlin' }));
vi.mock('../src/lib/turnstile', () => ({
  getTurnstileToken: async () => undefined,
  TURNSTILE_TOKEN_HEADER: 'cf-turnstile-response',
}));
vi.mock('../src/lib/error-monitoring', () => ({
  captureIssue: () => {},
  traceAction: () => {},
}));
vi.mock('../src/api/transit', () => ({ useLines: () => ({ data: [] }) }));

const {
  HOUR_MS,
  DAY_MS,
  reportsQueryOptions,
  stationReportCountQueryOptions,
  useReports,
  useStationReportCount,
} = await import('../src/api/reports');
const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  client.clear();
  requests.length = 0;
  failures.enabled = false;
  stationFixture = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Live reports and history cache isolation', () => {
  it.each([false, true])(
    'distinguishes a partial history from a failed refresh of complete cached history (cached older slice: %s)',
    async (cachedOlder) => {
      const older = reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS });
      await client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 }));
      if (cachedOlder) await client.fetchQuery(older);
      failures.enabled = true;
      await expect(client.fetchQuery({ ...older, staleTime: 0, retry: false })).rejects.toThrow();
      function HistoryConsumer() {
        const { data, hasCompleteData, isError } = useReports({
          mode: 'history',
          timeframeMs: DAY_MS,
        });
        return createElement(
          'div',
          null,
          JSON.stringify({ hasData: data !== undefined, hasCompleteData, isError }),
        );
      }
      const html = renderToString(
        createElement(QueryClientProvider, { client }, createElement(HistoryConsumer)),
      );
      expect(html).toContain('&quot;hasData&quot;:true');
      expect(html).toContain(`&quot;hasCompleteData&quot;:${cachedOlder}`);
      expect(html).toContain('&quot;isError&quot;:true');
    },
  );

  it('shares cached day history across consumers without another report request', async () => {
    await Promise.all([
      client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 })),
      client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS })),
    ]);
    function HistoryConsumer() {
      const { data, isLoading } = useReports({ mode: 'history', timeframeMs: DAY_MS });
      return createElement('div', null, isLoading ? 'loading' : data?.[0]?.stationId);
    }
    const render = () =>
      renderToString(
        createElement(QueryClientProvider, { client }, createElement(HistoryConsumer)),
      );
    expect(render()).toContain(observation.stationId);
    expect(render()).toContain(observation.stationId);
    expect(requests).toHaveLength(2);
  });

  it.each(['live first', 'history first'])(
    'keeps fallback predictions out of cached history (%s)',
    async (order) => {
      const liveOptions = reportsQueryOptions({ mode: 'live' });
      const historyOptions = reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 });
      if (order === 'live first') await client.fetchQuery(liveOptions);
      else await client.fetchQuery(historyOptions);

      expect(await client.fetchQuery(liveOptions)).toEqual([observation, prediction]);
      expect(await client.fetchQuery(historyOptions)).toEqual([observation]);
      expect(requests).toHaveLength(2);
      expect(client.getQueryData(liveOptions.queryKey)).toEqual([observation, prediction]);
      expect(client.getQueryData(historyOptions.queryKey)).toEqual([observation]);
    },
  );

  it('does not reuse a persisted report query from before the modes were separated', async () => {
    client.setQueryData(['reports', HOUR_MS, 0], [observation, prediction]);
    expect(
      await client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 })),
    ).toEqual([observation]);
    expect(requests).toHaveLength(1);
  });

  it.each([-90, 90])(
    'sends no client timestamps for live mode with %s seconds clock skew',
    async (seconds) => {
      vi.setSystemTime(new Date(Date.parse('2024-01-15T23:30:00Z') + seconds * 1000));
      await client.fetchQuery(reportsQueryOptions({ mode: 'live' }));
      expect(requests[0].search).toBe('?mode=live');
    },
  );

  it('keeps both day-history slices and station history on the historical policy', async () => {
    vi.setSystemTime(new Date('2024-01-15T23:30:00Z'));
    await client.fetchQuery(reportsQueryOptions({ mode: 'live' }));
    for (const options of [
      reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 }),
      reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS }),
      stationReportCountQueryOptions('station'),
    ]) {
      expect(await client.fetchQuery(options)).toEqual([observation]);
    }
    for (const request of requests.slice(1)) {
      expect(request.searchParams.get('mode')).toBe('history');
      expect(request.searchParams.has('from')).toBe(true);
      expect(request.searchParams.has('to')).toBe(true);
    }
  });
});

describe('Weekly station counts', () => {
  function Count() {
    return String(useStationReportCount('station'));
  }

  it.each(['complete', 'empty', 'partial', 'expired'] as const)(
    'uses the station endpoint only when needed with %s city history',
    async (state) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const now = Date.parse('2024-01-15T23:30:00Z');
      vi.setSystemTime(now);
      const boundary = { ...observation, timestamp: '2024-01-09T00:00:00Z' };
      const outside = { ...observation, timestamp: '2024-01-08T23:59:59Z' };
      const overlap = { ...observation, timestamp: '2024-01-15T00:00:00Z' };
      const pending = {
        ...observation,
        timestamp: '2024-01-15T23:20:00Z',
        optimisticId: 'pending',
      };
      const predicted = { ...prediction, timestamp: '2024-01-15T23:10:00Z' };
      stationFixture = [boundary, overlap, observation, predicted, pending];
      const seed = (fromAgo: number, toAgo: number, data: typeof stationFixture, updatedAt = now) =>
        client.setQueryData(
          reportsQueryOptions({ mode: 'history', fromAgo, toAgo }).queryKey,
          state === 'empty' ? [] : data,
          { updatedAt },
        );
      seed(HOUR_MS, 0, [observation, pending, predicted]);
      seed(DAY_MS, HOUR_MS, [overlap]);
      if (state !== 'partial') {
        seed(
          7 * DAY_MS,
          DAY_MS - HOUR_MS,
          [boundary, outside, overlap, { ...boundary, stationId: 'other' }],
          state === 'expired' ? now - HOUR_MS : now,
        );
      }

      const element = document.createElement('div');
      const root = createRoot(element);
      try {
        await act(async () =>
          root.render(createElement(QueryClientProvider, { client }, createElement(Count))),
        );
        await act(async () => vi.advanceTimersByTimeAsync(10));
        expect(element.textContent).toBe(state === 'empty' ? '0' : '3');
        const fallback = state === 'partial' || state === 'expired';
        expect(requests.map((request) => request.pathname)).toEqual(
          fallback ? ['/v0/reports/station'] : [],
        );
      } finally {
        act(() => root.unmount());
      }
    },
  );
});
