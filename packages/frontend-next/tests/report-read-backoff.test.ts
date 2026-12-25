import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { reportsQueryOptions, stationReportCountQueryOptions } from '@/api/reports';
import { riskQueryOptions } from '@/api/risk';

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('@/lib/city', () => ({ currentCitySlug: 'berlin' }));
vi.mock('@/lib/turnstile', () => ({ TURNSTILE_TOKEN_HEADER: 'test' }));
vi.mock('@/lib/error-monitoring', () => ({}));
vi.mock('@/api/transit', () => ({}));
vi.mock('@/lib/utils', () => ({ requireEnv: () => 'https://api.test' }));

const client = new QueryClient();
const request = vi.fn<typeof fetch>();
const busy = (seconds = 1) =>
  new Response(null, { status: 503, headers: { 'Retry-After': String(seconds) } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  client.clear();
  request.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(['reports', 'station', 'risk'] as const)(
  'uses the standard one-second retry for %s',
  async (surface) => {
    request
      .mockResolvedValueOnce(busy())
      .mockResolvedValueOnce(Response.json(surface === 'risk' ? { segments_risk: {} } : []));
    const result =
      surface === 'risk'
        ? client.fetchQuery(riskQueryOptions())
        : client.fetchQuery(
            surface === 'station'
              ? stationReportCountQueryOptions('A')
              : reportsQueryOptions({ mode: 'live' }),
          );
    const done = expect(result).resolves.toBeDefined();
    await vi.advanceTimersByTimeAsync(999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it('recovers from a short outage before the next map poll', async () => {
  request
    .mockResolvedValueOnce(busy())
    .mockResolvedValueOnce(busy())
    .mockResolvedValueOnce(Response.json([{ stationId: 'A' }]));
  const done = expect(
    client.fetchQuery(reportsQueryOptions({ mode: 'live' })),
  ).resolves.toMatchObject([{ stationId: 'A' }]);
  await vi.advanceTimersByTimeAsync(2999);
  expect(request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  await done;
  expect(request).toHaveBeenCalledTimes(3);
});

it('stops after two retries and retains the last successful map response', async () => {
  const options = reportsQueryOptions({ mode: 'live' });
  request
    .mockResolvedValueOnce(Response.json([{ stationId: 'A' }]))
    .mockImplementation(async () => busy());
  const previous = await client.fetchQuery(options);
  expect(previous).toMatchObject([{ stationId: 'A' }]);
  const done = expect(client.fetchQuery({ ...options, staleTime: 0 })).rejects.toMatchObject({
    status: 503,
  });
  await vi.advanceTimersByTimeAsync(30000);
  await done;
  expect(request).toHaveBeenCalledTimes(4);
  expect(client.getQueryData(options.queryKey)).toEqual(previous);
});

it('preserves the normal retry budget for network failures', async () => {
  request.mockRejectedValue(new TypeError('Network unavailable'));
  const done = expect(client.fetchQuery(riskQueryOptions())).rejects.toThrow('Network unavailable');
  await vi.advanceTimersByTimeAsync(7000);
  await done;
  expect(request).toHaveBeenCalledTimes(4);
});

it('does not retry early when a service needs longer to recover', async () => {
  request.mockResolvedValueOnce(busy(5));
  await expect(client.fetchQuery(riskQueryOptions())).rejects.toMatchObject({ status: 503 });
  expect(request).toHaveBeenCalledTimes(1);
});
