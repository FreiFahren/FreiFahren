// @vitest-environment happy-dom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { queryClient } from '../src/api/queryClient';
import { reportsQueryKey, useReports, useSubmitReport } from '../src/api/reports';
import { useRisk } from '../src/hooks/use-risk';

vi.mock('../src/lib/utils', () => ({ requireEnv: () => 'https://api.test' }));
vi.mock('../src/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../src/lib/city', () => ({ currentCitySlug: 'berlin' }));
vi.mock('../src/lib/turnstile', () => ({ TURNSTILE_TOKEN_HEADER: 'cf-turnstile-response' }));
vi.mock('../src/lib/error-monitoring', () => ({
  traceAction: (_name: string, action: () => unknown) => action(),
}));
vi.mock('../src/api/transit', () => ({ useLines: () => ({ data: [] }) }));

afterEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(['resume', 'unchanged resume', 'submission', 'report refresh'])(
  'refreshes the marker and its segment together on %s',
  async (trigger) => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let reported = false;
    const reads: string[] = [];
    vi.stubGlobal('fetch', async (url: URL, init?: RequestInit) => {
      const report = {
        stationId: 'station',
        lineId: null,
        directionId: null,
        isPredicted: false,
        timestamp: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
      if (init?.method === 'POST') {
        reported = true;
        return Response.json({ ...report, reportId: 1 });
      }
      const { pathname } = new URL(url);
      reads.push(pathname);
      if (pathname === '/v0/risk') {
        return Response.json({ segments_risk: reported ? { segment: { risk: 1 } } : {} });
      }
      if (pathname === '/v0/reports') return Response.json(reported ? [report] : []);
      throw new Error('Unexpected request ' + pathname);
    });

    const container = document.createElement('div');
    const root = createRoot(container);
    function MapData() {
      const reports = useReports({ mode: 'live' });
      const risk = useRisk();
      const submit = useSubmitReport();
      if (!reports.data || !risk.data) return null;
      const score = risk.data.segments_risk.segment?.risk ?? 0;
      return createElement(
        'button',
        {
          onClick: () =>
            submit.mutate({
              stationId: 'station',
              lineKey: null,
              directionStationId: null,
              attemptId: 'attempt',
            }),
        },
        `markers=${reports.data.length} risk=${score}`,
      );
    }

    const refreshReports = () =>
      act(async () => {
        await queryClient.invalidateQueries({ queryKey: reportsQueryKey });
      });
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    function changeVisibility(state: DocumentVisibilityState) {
      visibility.mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }
    const flush = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
    try {
      await act(async () =>
        root.render(
          createElement(QueryClientProvider, { client: queryClient }, createElement(MapData)),
        ),
      );
      await flush();
      expect(container.textContent).toBe('markers=0 risk=0');
      expect(reads.sort()).toEqual(['/v0/reports', '/v0/risk']);
      reads.length = 0;

      if (trigger === 'resume' || trigger === 'unchanged resume') {
        changeVisibility('hidden');
        await vi.advanceTimersByTimeAsync(9 * 60_000);
        expect(reads).toEqual([]);
        // Risk decays even if the report list stays the same.
        reported = trigger === 'resume';
        changeVisibility('visible');
      } else if (trigger === 'report refresh') {
        await refreshReports();
        await flush();
        expect(reads).toEqual(['/v0/reports']);
        reads.length = 0;
        reported = true;
        await refreshReports();
      } else {
        await act(async () => container.querySelector('button')!.click());
      }
      await flush();
      expect(container.textContent).toBe(
        trigger === 'unchanged resume' ? 'markers=0 risk=0' : 'markers=1 risk=1',
      );
      expect(reads.sort()).toEqual(['/v0/reports', '/v0/risk']);

      reads.length = 0;
      changeVisibility('hidden');
      changeVisibility('visible');
      await flush();
      expect(reads).toEqual([]);
    } finally {
      await act(async () => root.unmount());
    }
  },
);
