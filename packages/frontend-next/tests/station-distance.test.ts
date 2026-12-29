import { QueryClient } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

import { stationDistanceQueryOptions } from '@/api/transit';

vi.mock('@/lib/city', () => ({ currentCitySlug: 'berlin' }));
vi.mock('@/lib/utils', () => ({ requireEnv: () => 'https://api.test' }));

// Match the mounted browser query because fetchQuery alone defaults to zero retries.
const client = new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 0 } } });

afterEach(() => {
  client.clear();
  vi.unstubAllGlobals();
});

it('stops after one distance lookup when no path exists', async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 422 }));
  vi.stubGlobal('fetch', request);
  await expect(client.fetchQuery(stationDistanceQueryOptions('A', 'B'))).rejects.toMatchObject({
    status: 422,
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it('still recovers from temporary distance failures', async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Network error'))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ distance: 7 }));
  vi.stubGlobal('fetch', request);
  await expect(client.fetchQuery(stationDistanceQueryOptions('A', 'B'))).resolves.toBe(7);
  expect(request).toHaveBeenCalledTimes(3);
});
