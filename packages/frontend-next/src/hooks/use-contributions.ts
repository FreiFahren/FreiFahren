import type { Contribution, Contributions } from '@freifahren/contracts/fund';
import { queryOptions, useQuery, type UseQueryResult } from '@tanstack/react-query';

import { fetchFund } from '@/lib/fund-api';

export type { Contribution };

export const contributionsQueryOptions = (userId: string, sessionId: string) =>
  queryOptions({
    queryKey: ['fund', userId, sessionId, 'contributions'],
    queryFn: async ({ signal }): Promise<Contributions> =>
      (await fetchFund('/contributions', { signal })).json(),
    meta: { persist: false },
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.contributions.some(
        (row) => row.status === 'pending' || row.status === 'action_required',
      )
        ? 30_000
        : false,
  });

export function useContributions(
  userId: string,
  sessionId: string,
): UseQueryResult<Contributions, Error> {
  return useQuery(contributionsQueryOptions(userId, sessionId));
}
