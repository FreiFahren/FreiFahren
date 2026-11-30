import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { afterEach, expect, it, vi } from 'vitest';

const { requests, reports, lines, segments, failures, location } = vi.hoisted(() => {
  const now = Date.parse('2026-11-29T12:20:00.000Z');
  const reports = [
    {
      stationId: 'moritzplatz',
      timestamp: new Date(now).toISOString(),
      lineId: 'U8',
      directionId: 'wittenau',
      isPredicted: false,
      expiresAt: new Date(now + 60_000).toISOString(),
    },
    {
      stationId: 'kotti',
      timestamp: new Date(now - 5 * 60_000).toISOString(),
      lineId: 'U8',
      directionId: 'wittenau',
      isPredicted: false,
      expiresAt: new Date(now - 60_000).toISOString(),
    },
  ];
  return {
    requests: [] as string[],
    failures: { enabled: false },
    location: { loading: false },
    reports,
    lines: [
      {
        id: 'U8',
        name: 'U8',
        type: 'subway',
        isCircular: false,
        color: '#fff',
        stations: ['kotti', 'moritzplatz', 'wittenau'],
      },
    ],
    segments: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [] },
          properties: { id: 1, line: 'U8', from: 'kotti', to: 'moritzplatz', color: '#fff' },
        },
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [] },
          properties: { id: 2, line: 'U8', from: 'moritzplatz', to: 'wittenau', color: '#fff' },
        },
      ],
    },
  };
});
vi.mock('../src/api/client', () => ({
  API_URL: 'https://api.test',
  fetchJson: async (path: string) => {
    requests.push(path);
    if (failures.enabled) throw new Error('Offline');
    if (path.startsWith('/v0/reports?')) {
      const params = new URL(path, 'https://api.test').searchParams;
      const from = Date.parse(params.get('from') ?? '');
      const to = Date.parse(params.get('to') ?? '');
      return reports.filter(
        (report) => Date.parse(report.timestamp) >= from && Date.parse(report.timestamp) <= to,
      );
    }
    if (path === '/v0/transit/lines') return lines;
    if (path === '/v0/transit/segments') return segments;
    throw new Error(`Unexpected request: ${path}`);
  },
}));
vi.mock('../src/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../src/lib/turnstile', () => ({ TURNSTILE_TOKEN_HEADER: 'cf-turnstile-response' }));
vi.mock('../src/lib/error-monitoring', () => ({ captureIssue: vi.fn(), traceAction: vi.fn() }));
vi.mock('../src/lib/haptics', () => ({ selectionTap: vi.fn() }));
vi.mock('../src/contexts/Geolocation.context', () => ({
  useGeolocation: () => ({ position: null, status: location.loading ? 'loading' : 'idle' }),
}));
vi.mock('../src/lib/i18n', async () => {
  const { createInstance } = await import('i18next');
  const { initReactI18next } = await import('react-i18next');
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: 'en', fallbackLng: 'en' });
  return { i18n };
});
vi.mock('../src/routes/reports/stations', () => ({ Route: { to: '/reports/stations' } }));
vi.mock('../src/routes/_map/reports/$stationId', () => ({ Route: { to: '/reports/$stationId' } }));
vi.mock('../src/routes/_map/station/$stationId', () => ({ Route: { to: '/station/$stationId' } }));
vi.mock('../src/routes/_map/line/$lineName', () => ({ Route: { to: '/line/$lineName' } }));

import {
  DAY_MS,
  HOUR_MS,
  reportsQueryOptions,
  stationReportCountQueryOptions,
  type Report,
} from '../src/api/reports';
import { linesQueryOptions, segmentsQueryOptions, stationsQueryOptions } from '../src/api/transit';
import { useMatchingReports } from '../src/hooks/use-matching-reports';
import { MatchingReports } from '../src/components/reports/matching-reports';
import { ReportDetail } from '../src/components/map/ReportDetail';

async function renderMatchingPage({ client, report }: { client: QueryClient; report: Report }) {
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: '/reports/stations',
    component: () => createElement(MatchingReports, { report }),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      route,
      createRoute({ getParentRoute: () => root, path: '/reports/$stationId' }),
      createRoute({ getParentRoute: () => root, path: '/station/$stationId' }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/reports/stations'] }),
  });
  await router.load();
  return renderToString(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })),
  );
}

afterEach(() => {
  requests.length = 0;
  failures.enabled = false;
  location.loading = false;
  vi.useRealTimers();
});

it.each([
  { hoursLater: 2, failedSlice: 'older' },
  { hoursLater: 0, failedSlice: 'recent' },
  { hoursLater: 5 / 6, failedSlice: 'older' },
])(
  'shows a retry state when the $failedSlice slice is missing after $hoursLater hours',
  async ({ hoursLater, failedSlice }) => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(reports[0].timestamp) + hoursLater * HOUR_MS);
    const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
    const recent = reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 });
    const older = reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS });
    try {
      await Promise.all([
        client.fetchQuery(failedSlice === 'older' ? recent : older),
        client.fetchQuery(linesQueryOptions()),
        client.fetchQuery(segmentsQueryOptions()),
      ]);
      failures.enabled = true;
      await expect(
        client.fetchQuery({ ...(failedSlice === 'older' ? older : recent), retry: false }),
      ).rejects.toThrow();
      const before = requests.length;
      const html = await renderMatchingPage({ client, report: reports[0] });
      expect(html).toContain('role="alert"');
      expect(html).toContain('Try again');
      expect(requests).toHaveLength(before);
    } finally {
      client.clear();
    }
  },
);

it('keeps cached matches available after background history and transit refreshes fail', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(reports[0].timestamp));
  const client = new QueryClient();
  const queries = [
    () =>
      client.fetchQuery({
        ...reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 }),
        staleTime: 0,
        retry: false,
      }),
    () =>
      client.fetchQuery({
        ...reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS }),
        staleTime: 0,
        retry: false,
      }),
    () => client.fetchQuery({ ...linesQueryOptions(), staleTime: 0, retry: false }),
    () => client.fetchQuery({ ...segmentsQueryOptions(), staleTime: 0, retry: false }),
  ];
  try {
    await Promise.all(queries.map((query) => query()));
    failures.enabled = true;
    const refreshes = await Promise.allSettled(queries.map((query) => query()));
    expect(refreshes.every((refresh) => refresh.status === 'rejected')).toBe(true);
    const before = requests.length;
    function MatchingView() {
      const { matches, isPending, isError } = useMatchingReports(reports[0]);
      return createElement(
        'div',
        null,
        JSON.stringify({ stations: matches.map((m) => m.report.stationId), isPending, isError }),
      );
    }
    const html = renderToString(
      createElement(QueryClientProvider, { client }, createElement(MatchingView)),
    );
    expect(html).toContain('kotti');
    expect(html).toContain('&quot;isError&quot;:false');
    expect(html).toContain('&quot;isPending&quot;:false');
    expect(requests).toHaveLength(before);
  } finally {
    client.clear();
  }
});

it.each([
  { hoursLater: 0, destination: '/reports/kotti' },
  { hoursLater: 2, destination: '/station/kotti' },
])(
  'uses normal report-row navigation after $hoursLater hours without another request',
  async ({ hoursLater, destination }) => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(reports[0].timestamp) + hoursLater * HOUR_MS);
    const client = new QueryClient();
    try {
      await Promise.all([
        client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 })),
        client.fetchQuery(
          reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS }),
        ),
        client.fetchQuery(linesQueryOptions()),
        client.fetchQuery(segmentsQueryOptions()),
      ]);
      client.setQueryData(stationsQueryOptions().queryKey, {
        kotti: {
          id: 'kotti',
          name: 'Kottbusser Tor',
          lines: ['U8'],
          coordinates: { latitude: 0, longitude: 0 },
        },
      });
      const before = requests.length;
      const html = await renderMatchingPage({ client, report: reports[0] });
      expect(html).toContain('Kottbusser Tor');
      expect(html).toContain(`href="${destination}"`);
      expect(requests).toHaveLength(before);
    } finally {
      client.clear();
    }
  },
);

it.each([0, 1])(
  'renders either side of a match from the shared history cache without another request (report %i)',
  async (reportIndex) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(reports[0].timestamp));
    const client = new QueryClient();
    try {
      await Promise.all([
        client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 })),
        client.fetchQuery(
          reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS }),
        ),
        client.fetchQuery(linesQueryOptions()),
        client.fetchQuery(segmentsQueryOptions()),
      ]);
      const before = requests.length;
      function MatchingView() {
        const { matches, isPending } = useMatchingReports(reports[reportIndex]);
        return createElement(
          'div',
          null,
          isPending ? 'loading' : matches.map((m) => m.report.stationId).join(','),
        );
      }
      const render = () =>
        renderToString(createElement(QueryClientProvider, { client }, createElement(MatchingView)));
      expect(render()).toContain(reports[1 - reportIndex].stationId);
      expect(render()).toContain(reports[1 - reportIndex].stationId);
      expect(requests).toHaveLength(before);
      expect(requests.filter((path) => path.startsWith('/v0/reports?'))).toHaveLength(2);
    } finally {
      client.clear();
    }
  },
);

it.each([
  { name: 'predicted', overrides: { isPredicted: true }, loadingLocation: false },
  { name: 'pending', overrides: { optimisticId: 'pending' }, loadingLocation: false },
  {
    name: 'predicted with location loading',
    overrides: { isPredicted: true },
    loadingLocation: true,
  },
])(
  'does not start matching queries for a $name report card',
  async ({ overrides, loadingLocation }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(reports[0].timestamp));
    const client = new QueryClient();
    location.loading = loadingLocation;
    const selected = { ...reports[0], ...overrides };
    const station = {
      id: selected.stationId,
      name: 'Moritzplatz',
      lines: ['U8'],
      coordinates: { latitude: 0, longitude: 0 },
    };
    try {
      client.setQueryData(reportsQueryOptions({ mode: 'live' }).queryKey, [selected]);
      client.setQueryData(stationReportCountQueryOptions(station.id).queryKey, [selected]);
      client.setQueryData(linesQueryOptions().queryKey, lines);
      client.setQueryData(stationsQueryOptions().queryKey, { [station.id]: station });
      const root = createRootRoute();
      const route = createRoute({
        getParentRoute: () => root,
        path: '/reports/$stationId',
        component: () => createElement(ReportDetail, { station, onClose: vi.fn() }),
      });
      const router = createRouter({
        routeTree: root.addChildren([
          route,
          createRoute({ getParentRoute: () => root, path: '/station/$stationId' }),
          createRoute({ getParentRoute: () => root, path: '/line/$lineName' }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/reports/${station.id}`] }),
      });
      await router.load();
      const html = renderToString(
        createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })),
      );
      expect(html).toContain('Moritzplatz');
      expect(html).not.toContain('group/support');
      if (loadingLocation) expect(html).toContain('min-h-5');
      else expect(html).not.toContain('min-h-5');
      expect(requests).toEqual([]);
      expect(
        client.getQueryState(
          reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 }).queryKey,
        ),
      ).toBeUndefined();
      expect(
        client.getQueryState(
          reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS }).queryKey,
        ),
      ).toBeUndefined();
      expect(client.getQueryState(segmentsQueryOptions().queryKey)).toBeUndefined();
    } finally {
      client.clear();
    }
  },
);
