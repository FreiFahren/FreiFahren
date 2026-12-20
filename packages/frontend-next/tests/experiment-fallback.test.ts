// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.stubGlobal('__BUILD_ID__', 'test');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock('posthog-js');
  vi.resetModules();
  vi.useRealTimers();
});

async function load() {
  const { loadPostHog } = await import('@/lib/posthog-client');
  const { assignExperimentVariant } = await import('@/lib/experiments');
  return { loadPostHog, assignExperimentVariant };
}

it('falls back at once when analytics has no key', async () => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_POSTHOG_KEY', '');
  const { loadPostHog, assignExperimentVariant } = await load();
  const assigned = vi.fn();

  assignExperimentVariant('some-experiment', assigned, { onUnavailable: 'test' });
  expect(assigned).not.toHaveBeenCalled();
  await loadPostHog(false);
  expect(assigned).toHaveBeenCalledExactlyOnceWith('test');

  const later = vi.fn();
  assignExperimentVariant('some-experiment', later);
  expect(later).toHaveBeenCalledExactlyOnceWith(false);

  vi.advanceTimersByTime(2000);
  expect(assigned).toHaveBeenCalledTimes(1);
  expect(later).toHaveBeenCalledTimes(1);
});

it('falls back at once when the analytics sdk fails to load', async () => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_POSTHOG_KEY', 'key');
  vi.doMock('posthog-js', () => {
    throw new Error('blocked');
  });
  const { loadPostHog, assignExperimentVariant } = await load();
  const assigned = vi.fn();

  assignExperimentVariant('some-experiment', assigned, { onUnavailable: 'test' });
  await loadPostHog(false);
  expect(assigned).toHaveBeenCalledExactlyOnceWith('test');
});
