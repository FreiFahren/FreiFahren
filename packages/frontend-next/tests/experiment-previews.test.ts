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
  ['/?map-location-button=control', 'control', 'test'],
  ['/?contribute-modal-timing=control', 'test', 'control'],
] as const)('previews both experiment paths at %s without analytics', async (url, map, report) => {
  vi.stubEnv('VITE_PREVIEW', 'true');
  vi.stubEnv('VITE_POSTHOG_KEY', '');
  window.history.replaceState(null, '', url);
  const { assignExperimentVariant } = await import('@/lib/experiments');
  const { FEATURE_FLAGS, getFeatureFlagVariant } = await import('@/lib/feature-flags');
  window.history.replaceState(null, '', '/report');
  const assigned = vi.fn();
  assignExperimentVariant('map-location-button', assigned);
  expect(assigned).toHaveBeenCalledWith(map);
  expect(getFeatureFlagVariant(FEATURE_FLAGS.contributeModalTiming)).toBe(report);
  expect(enqueuePostHog).not.toHaveBeenCalled();
});

it.each([
  [undefined, ''],
  [undefined, 'key'],
  ['true', 'key'],
])('does not force variants with preview=%s and key=%s', async (preview, key) => {
  vi.stubEnv('VITE_PREVIEW', preview);
  vi.stubEnv('VITE_POSTHOG_KEY', key);
  window.history.replaceState(null, '', '/?another-experiment=control');
  const { previewVariant } = await import('@/lib/experiments');
  expect(previewVariant('another-experiment')).toBeUndefined();
});
