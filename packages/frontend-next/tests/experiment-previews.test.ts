// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

const enqueuePostHog = vi.fn();
vi.mock('@/lib/posthog-client', () => ({ enqueuePostHog }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});

it.each([
  ['/', 'test', 'test'],
  ['/?report-direction-hint=control', 'control', 'test'],
  ['/?contribute-modal-timing=control', 'test', 'control'],
] as const)(
  'previews both experiment paths at %s without analytics',
  async (url, direction, timing) => {
    vi.stubEnv('VITE_PREVIEW', 'true');
    vi.stubEnv('VITE_POSTHOG_KEY', '');
    window.history.replaceState(null, '', url);
    const { assignExperimentVariant } = await import('@/lib/experiments');
    const { FEATURE_FLAGS, getFeatureFlagVariant } = await import('@/lib/feature-flags');
    window.history.replaceState(null, '', '/report');
    const assigned = vi.fn();
    assignExperimentVariant('report-direction-hint', assigned);
    expect(assigned).toHaveBeenCalledWith(direction);
    expect(getFeatureFlagVariant(FEATURE_FLAGS.contributeModalTiming)).toBe(timing);
    expect(enqueuePostHog).not.toHaveBeenCalled();
  },
);

it.each([
  [undefined, ''],
  [undefined, 'key'],
  ['false', 'key'],
])('does not force variants with preview=%s and key=%s', async (preview, key) => {
  vi.stubEnv('VITE_PREVIEW', preview);
  vi.stubEnv('VITE_POSTHOG_KEY', key);
  window.history.replaceState(null, '', '/?another-experiment=control');
  const { previewVariant } = await import('@/lib/experiments');
  expect(previewVariant('another-experiment')).toBeUndefined();
});

it.each(['', 'key'])('enables all preview features regardless of analytics key %s', async (key) => {
  vi.stubEnv('VITE_PREVIEW', 'true');
  vi.stubEnv('VITE_POSTHOG_KEY', key);
  const { FEATURE_FLAGS, getFeatureFlag, getFeatureFlagVariant } =
    await import('@/lib/feature-flags');
  for (const flag of Object.values(FEATURE_FLAGS)) expect(getFeatureFlag(flag)).toBe(true);
  expect(getFeatureFlagVariant(FEATURE_FLAGS.contributeModalTiming)).toBe('test');
  expect(enqueuePostHog).not.toHaveBeenCalled();
});

it('keeps production flags closed until targeting resolves', async () => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_PREVIEW', 'false');
  vi.stubEnv('VITE_POSTHOG_KEY', '');
  const { FEATURE_FLAGS, getFeatureFlag } = await import('@/lib/feature-flags');
  expect(getFeatureFlag(FEATURE_FLAGS.fund)).toBe(false);
});
