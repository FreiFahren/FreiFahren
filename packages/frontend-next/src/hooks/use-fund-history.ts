import { queryOptions, useQuery } from '@tanstack/react-query';

import { fetchFund, type Fine } from '@/lib/fund-api';

export type { Fine } from '@/lib/fund-api';

const HISTORY_REFRESH_MS = 30_000;

export const fundHistoryKey = (userId: string, sessionId: string) =>
  ['fund', userId, sessionId, 'fines'] as const;

export const fundHistoryQueryOptions = (userId: string, sessionId: string) =>
  queryOptions({
    queryKey: fundHistoryKey(userId, sessionId),
    queryFn: async ({ signal }): Promise<Fine[]> => (await fetchFund('/fines', { signal })).json(),
    // Upload dates and statuses are private member data. Keep them out of
    // the shared IndexedDB cache so they are not retained after sign-out or browser restarts.
    meta: { persist: false },
    gcTime: 0,
    staleTime: HISTORY_REFRESH_MS,
    refetchInterval: HISTORY_REFRESH_MS,
    retry: 1,
  });

export function useFundHistory(userId: string, sessionId: string) {
  return useQuery(fundHistoryQueryOptions(userId, sessionId));
}
