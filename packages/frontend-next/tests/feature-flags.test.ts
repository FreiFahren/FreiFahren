// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

const isFeatureEnabled = vi.fn();
const readVariant = vi.fn();

vi.mock('@/lib/posthog-client', () => ({
  enqueuePostHog: (op: (posthog: unknown) => void) =>
    op({
      onFeatureFlags: (sync: () => void) => {
        sync();
        return () => undefined;
      },
      isFeatureEnabled,
      getFeatureFlag: readVariant,
    }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
});

async function loadFlags() {
  vi.stubEnv('VITE_POSTHOG_KEY', 'key');
  return import('@/lib/feature-flags');
}

it('hides notifications for the experiment control group', async () => {
  isFeatureEnabled.mockReturnValue(true);
  readVariant.mockImplementation((key: string) => (key === 'notifications' ? 'control' : true));
  const { FEATURE_FLAGS, getFeatureFlag } = await loadFlags();
  expect(getFeatureFlag(FEATURE_FLAGS.notifications)).toBe(false);
});

it('keeps other flags on when posthog enables them, even for a control variant', async () => {
  isFeatureEnabled.mockReturnValue(true);
  readVariant.mockReturnValue('control');
  const { FEATURE_FLAGS, getFeatureFlag } = await loadFlags();
  expect(getFeatureFlag(FEATURE_FLAGS.announcements)).toBe(true);
});
