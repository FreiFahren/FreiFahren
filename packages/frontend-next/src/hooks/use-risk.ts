import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { riskQueryOptions } from '@/api/risk';
import { FEATURE_FLAGS, useFeatureFlag } from '@/lib/feature-flags';

// The flag resolves after startup and switches the query key, so the live colors stay on screen
// until the historical response arrives instead of the lines flashing blank.
export const useRisk = () =>
  useQuery({
    ...riskQueryOptions(useFeatureFlag(FEATURE_FLAGS.historicalRisk)),
    placeholderData: keepPreviousData,
  });
