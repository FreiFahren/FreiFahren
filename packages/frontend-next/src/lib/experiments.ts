import { enqueuePostHog } from '@/lib/posthog-client';
import { isPreviewBuild, optionalEnv } from '@/lib/utils';

export type ExperimentVariant = 'control' | 'test';

// Read once so client-side navigation (e.g. opening a report) cannot drop a preview override.
const previewParams =
  isPreviewBuild && !optionalEnv('VITE_POSTHOG_KEY')
    ? new URLSearchParams(window.location.search)
    : null;

export function previewVariant(key: string): ExperimentVariant | undefined {
  if (!previewParams) return undefined;
  return previewParams.get(key) === 'control' ? 'control' : 'test';
}

// For experiments that must only record exposure once the visitor is eligible. Keep these
// keys out of FEATURE_FLAGS, which the shared store evaluates eagerly at startup.
export function assignExperimentVariant(
  key: string,
  onAssigned: (variant: ExperimentVariant | false) => void,
  {
    recordExposure = true,
    onUnavailable = false,
  }: { recordExposure?: boolean; onUnavailable?: ExperimentVariant | false } = {},
) {
  const preview = previewVariant(key);
  if (preview) {
    onAssigned(preview);
    return;
  }

  let finished = false;
  let unsubscribe: (() => void) | undefined;

  function cancel() {
    finished = true;
    clearTimeout(timeout);
    unsubscribe?.();
  }

  function assign(variant: ExperimentVariant | false) {
    if (finished) return;
    cancel();
    onAssigned(variant);
  }

  // Fall back without exposure when analytics is blocked or flags never arrive. A session without
  // the SDK falls back at once; the timeout covers flags that are slow or never answer.
  const timeout = setTimeout(() => assign(onUnavailable), 2000);
  enqueuePostHog(
    (posthog) => {
      if (finished) return;
      unsubscribe = posthog.onFeatureFlags((_, variants, context) => {
        if (finished) return;
        const variant = variants[key];
        if (context?.errorsLoading) {
          assign(onUnavailable);
          return;
        }
        if (variant !== 'control' && variant !== 'test') {
          assign(false);
          return;
        }
        if (!recordExposure) {
          assign(variant);
          return;
        }
        const value = posthog.getFeatureFlag(key, { fresh: true });
        assign(value === 'control' || value === 'test' ? value : false);
      });
      // The SDK calls back synchronously when flags are already loaded.
      if (finished) unsubscribe();
    },
    () => assign(onUnavailable),
  );
  return cancel;
}
