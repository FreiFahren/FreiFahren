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
      expiresAt: new Date(now + 120_000).toISOString(),
    },
    {
      stationId: 'kotti',
      timestamp: new Date(now - 5 * 60_000).toISOString(),
      lineId: 'U8',
      directionId: 'wittenau',
      isPredicted: false,
      expiresAt: new Date(now + 30_000).toISOString(),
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
        key: 'U8',
        type: 'subway',
        transportMode: 'subway',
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
      if (params.get('mode') === 'live') return reports;
      const from = Date.parse(params.get('from') ?? '');
      const to = Date.parse(params.get('to') ?? '');
      return reports.filter(
        (report) => Date.parse(report.timestamp) >= from && Date.parse(report.timestamp) <= to,
      );
    }
    if (path === '/v0/transit/stations')
      return {
        kotti: {
          name: 'Kottbusser Tor',
          coordinates: { latitude: 0, longitude: 0 },
          lines: ['U8'],
        },
      };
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
import { ReportsSummary } from '../src/components/reports/ReportsSummary';
import { REPORT_RECOMPUTE_INTERVAL_MS } from '../src/lib/report-decay';

async function renderReportsPage({
  client,
  report,
  component = MatchingReports,
}: {
  client: QueryClient;
  report: Report;
  component?: typeof MatchingReports;
}) {
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: '/reports/stations',
    component: () => createElement(component, { report }),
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

const liveOptions = () => reportsQueryOptions({ mode: 'live' });

async function warmMap(client: QueryClient) {
  await Promise.all([
    client.fetchQuery(liveOptions()),
    client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 })),
    client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS })),
    client.fetchQuery(linesQueryOptions()),
    client.fetchQuery(segmentsQueryOptions()),
    client.fetchQuery(stationsQueryOptions()),
  ]);
}

function renderMatches(client: QueryClient, index: number) {
  function MatchingView() {
    const { matches, isPending, isError } = useMatchingReports(reports[index]);
    return createElement(
      'div',
      null,
      JSON.stringify({ stations: matches.map((m) => m.report.stationId), isPending, isError }),
    );
  }
  return renderToString(
    createElement(QueryClientProvider, { client }, createElement(MatchingView)),
  );
}

it.each([0, 1])(
  'reuses the existing map and history caches from either side (report %i)',
  async (index) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(reports[0].timestamp));
    const client = new QueryClient();
    try {
      await warmMap(client);
      const before = requests.length;
      expect(renderMatches(client, index)).toContain(reports[1 - index].stationId);
      expect(renderMatches(client, index)).toContain(reports[1 - index].stationId);
      expect(requests).toHaveLength(before);
      expect(requests.filter((path) => path.startsWith('/v0/reports?'))).toHaveLength(3);
    } finally {
      client.clear();
    }
  },
);

it.each([
  { elapsed: 0, destination: '/reports/kotti' },
  { elapsed: REPORT_RECOMPUTE_INTERVAL_MS, destination: '/station/kotti' },
])(
  'opens a matching report at the correct destination after $elapsed milliseconds',
  async ({ elapsed, destination }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(reports[0].timestamp));
    const client = new QueryClient();
    try {
      await warmMap(client);
      vi.setSystemTime(Date.parse(reports[0].timestamp) + elapsed);
      const before = requests.length;
      const html = await renderReportsPage({ client, report: reports[0] });
      expect(html).toContain('Kottbusser Tor');
      expect(html).toContain(`href="${destination}"`);
      expect(requests).toHaveLength(before);
    } finally {
      client.clear();
    }
  },
);

it.each([
  { elapsed: 0, destination: '/reports/kotti' },
  { elapsed: REPORT_RECOMPUTE_INTERVAL_MS, destination: '/station/kotti' },
])(
  'routes summary rows using expiry after $elapsed milliseconds',
  async ({ elapsed, destination }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(reports[0].timestamp));
    const client = new QueryClient();
    try {
      await warmMap(client);
      vi.setSystemTime(Date.parse(reports[0].timestamp) + elapsed);
      const before = requests.length;
      const html = await renderReportsPage({
        client,
        report: reports[0],
        component: ReportsSummary,
      });
      expect(html).toContain('Kottbusser Tor');
      expect(html).toContain(`href="${destination}"`);
      expect(html).not.toContain(`href="${elapsed === 0 ? '/station/kotti' : '/reports/kotti'}"`);
      expect(requests).toHaveLength(before);
    } finally {
      client.clear();
    }
  },
);

it('keeps recent expired support until the selected report expires', async () => {
  vi.useFakeTimers();
  const now = Date.parse(reports[0].timestamp);
  vi.setSystemTime(now);
  const client = new QueryClient();
  try {
    await warmMap(client);
    const before = requests.length;
    expect(renderMatches(client, 0)).toContain('kotti');
    vi.setSystemTime(now + REPORT_RECOMPUTE_INTERVAL_MS);
    expect(renderMatches(client, 0)).toContain('kotti');
    expect(renderMatches(client, 1)).toContain('&quot;stations&quot;:[]');
    vi.setSystemTime(now + 120_000);
    expect(renderMatches(client, 0)).toContain('&quot;stations&quot;:[]');
    expect(requests).toHaveLength(before);
  } finally {
    client.clear();
  }
});

it('shows an empty live list for an expired report reference', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(reports[0].timestamp) + 120_000);
  const client = new QueryClient();
  try {
    await warmMap(client);
    const html = await renderReportsPage({ client, report: reports[0] });
    expect(html).not.toContain('href="/reports/kotti"');
    expect(html).not.toContain('role="alert"');
    expect(requests.filter((path) => path.startsWith('/v0/reports?'))).toHaveLength(3);
  } finally {
    client.clear();
  }
});

it('keeps cached live matches after a background refresh fails', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(reports[0].timestamp));
  const client = new QueryClient();
  try {
    await warmMap(client);
    failures.enabled = true;
    await expect(
      client.fetchQuery({ ...liveOptions(), staleTime: 0, retry: false }),
    ).rejects.toThrow();
    const before = requests.length;
    const html = await renderReportsPage({ client, report: reports[0] });
    expect(html).toContain('href="/reports/kotti"');
    expect(html).not.toContain('role="alert"');
    expect(requests).toHaveLength(before);
  } finally {
    client.clear();
  }
});

it('uses recent expired history when the supporting report has left the live cache', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(reports[0].timestamp) + 30_000);
  const client = new QueryClient();
  try {
    await warmMap(client);
    client.setQueryData(liveOptions().queryKey, [reports[0]]);
    const before = requests.length;
    const html = await renderReportsPage({ client, report: reports[0] });
    expect(html).toContain('Kottbusser Tor');
    expect(html).toContain('href="/station/kotti"');
    expect(requests).toHaveLength(before);
  } finally {
    client.clear();
  }
});

it.each([5, 40])('uses live expiry over stale history with a %i-minute gap', async (gap) => {
  vi.useFakeTimers();
  const now = Date.parse(reports[0].timestamp);
  vi.setSystemTime(now);
  const client = new QueryClient();
  try {
    await warmMap(client);
    const older = { ...reports[1], timestamp: new Date(now - gap * 60_000).toISOString() };
    client.setQueryData(
      reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 }).queryKey,
      [reports[0], older],
    );
    client.setQueryData(liveOptions().queryKey, [
      reports[0],
      { ...older, expiresAt: new Date(now).toISOString() },
    ]);
    const html = await renderReportsPage({ client, report: reports[0] });
    expect(html).not.toContain('href="/reports/kotti"');
    if (gap <= 20) expect(html).toContain('href="/station/kotti"');
    else expect(html).not.toContain('Kottbusser Tor');
  } finally {
    client.clear();
  }
});

it.each([true, false])(
  'handles missing history with an available live match: %s',
  async (hasLiveMatch) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(reports[0].timestamp));
    const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
    try {
      await Promise.all([
        client.fetchQuery(liveOptions()),
        client.fetchQuery(linesQueryOptions()),
        client.fetchQuery(segmentsQueryOptions()),
        client.fetchQuery(stationsQueryOptions()),
      ]);
      if (!hasLiveMatch) client.setQueryData(liveOptions().queryKey, [reports[0]]);
      failures.enabled = true;
      await Promise.all([
        expect(
          client.fetchQuery({
            ...reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 }),
            retry: false,
          }),
        ).rejects.toThrow(),
        expect(
          client.fetchQuery({
            ...reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS }),
            retry: false,
          }),
        ).rejects.toThrow(),
      ]);
      const html = await renderReportsPage({ client, report: reports[0] });
      if (hasLiveMatch) {
        expect(html).toContain('href="/reports/kotti"');
        expect(html).not.toContain('role="alert"');
      } else {
        expect(html).toContain('role="alert"');
        expect(html).toContain('Try again');
      }
    } finally {
      client.clear();
    }
  },
);

it('offers retry when live reports fail without cached data', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(reports[0].timestamp));
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  try {
    await Promise.all([
      client.fetchQuery(linesQueryOptions()),
      client.fetchQuery(segmentsQueryOptions()),
    ]);
    await Promise.all([
      client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 })),
      client.fetchQuery(reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS })),
    ]);
    failures.enabled = true;
    await expect(client.fetchQuery({ ...liveOptions(), retry: false })).rejects.toThrow();
    const html = await renderReportsPage({ client, report: reports[0] });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Try again');
  } finally {
    client.clear();
  }
});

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
      client.setQueryData(liveOptions().queryKey, [selected]);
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
      // The station counter subscribes to history without starting the matching queries.
      const history = client
        .getQueryCache()
        .findAll({ queryKey: ['reports'] })
        .filter((query) => query.queryKey.at(-1) === 'history');
      expect(
        history.every(
          (query) => query.state.data === undefined && query.state.fetchStatus === 'idle',
        ),
      ).toBe(true);
      expect(client.getQueryState(segmentsQueryOptions().queryKey)).toBeUndefined();
    } finally {
      client.clear();
    }
  },
);
