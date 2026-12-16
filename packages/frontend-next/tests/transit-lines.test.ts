import { QueryClient } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';

import { fetchJson } from '@/api/client';
import { linesQueryOptions, type Line } from '@/api/transit';
import { distinctLines } from '@/lib/transport-modes';

vi.mock('@/api/client', () => ({ fetchJson: vi.fn() }));

const tram: Line = {
  id: '12',
  key: '12',
  name: '12',
  type: 'tram',
  transportMode: 'tram',
  isCircular: false,
  color: '#be1414',
  stations: ['hackescher-markt'],
};
const rail: Line = {
  ...tram,
  id: 'S1',
  key: 'S1',
  name: 'S1',
  type: 'light_rail',
  transportMode: 's_bahn',
  color: '#dd0b78',
  stations: ['friedrichstrasse'],
};
const current = [tram, rail];
const request = vi.mocked(fetchJson);
beforeEach(() => {
  request.mockReset();
});

it('accepts a complete network without a second request', async () => {
  request.mockResolvedValueOnce(current);
  expect(await new QueryClient().fetchQuery(linesQueryOptions())).toEqual(current);
  expect(request).toHaveBeenCalledTimes(1);
});

it.each(['key', 'transportMode'])(
  'recovers missing %s before the picker sees the lines',
  async (field) => {
    const older = current.map((line) => ({ ...line, [field]: undefined }));
    request.mockResolvedValueOnce(older).mockResolvedValueOnce(current);
    const loaded = await new QueryClient().fetchQuery(linesQueryOptions());
    expect(distinctLines(loaded).map((line) => line.key)).toEqual(['12', 'S1']);
    expect(loaded[1].transportMode).toBe('s_bahn');
    expect(request).toHaveBeenNthCalledWith(2, '/v0/transit/lines?schema=2', { cache: 'no-store' });
  },
);

it('keeps the previous network when both responses contain an invalid service', async () => {
  const client = new QueryClient();
  const options = linesQueryOptions();
  request.mockResolvedValueOnce(current);
  await client.fetchQuery(options);
  request.mockResolvedValue([tram, { ...rail, transportMode: 'unknown' }]);
  await expect(client.fetchQuery(options)).rejects.toThrow();
  expect(client.getQueryData(options.queryKey)).toEqual(current);
  expect(request).toHaveBeenCalledTimes(3);
});
