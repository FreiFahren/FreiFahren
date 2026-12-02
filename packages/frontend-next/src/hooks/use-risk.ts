import { useQuery } from '@tanstack/react-query';

import { riskQueryOptions } from '@/api/risk';

export const useRisk = () => useQuery(riskQueryOptions());
