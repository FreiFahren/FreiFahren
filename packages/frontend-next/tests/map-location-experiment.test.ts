// @vitest-environment happy-dom
import { act, createElement, createRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useMapLocationSharing } from '@/hooks/use-location-sharing';
import { LOCATION_PROMPT_DELAY_MS } from '@/lib/location-prompt';

const requestLocation = vi.fn();
const readFlag = vi.fn();
const track = vi.fn();
let action: 'request' | 'denied' | 'prompt';
let status: 'idle' | 'loading' | 'denied';
let resolveFlags: ((variant?: string) => void) | undefined;

vi.mock('@/lib/analytics', () => ({ track: (...args: unknown[]) => track(...args) }));
vi.mock('@/contexts/Geolocation.context', () => ({
  useGeolocation: () => ({ position: null, requestLocation, status }),
}));
vi.mock('@/lib/location-prompt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/location-prompt')>()),
  getLocationSharingAction: async () => action,
}));
vi.mock('@/lib/posthog-client', () => ({
  enqueuePostHog: (op: (client: unknown) => void) =>
    op({
      onFeatureFlags: (callback: (keys: string[], variants: Record<string, string>) => void) => {
        resolveFlags = (variant = 'test') => callback([], { 'map-location-button': variant });
        return () => {
          resolveFlags = undefined;
        };
      },
      getFeatureFlag: readFlag,
    }),
}));

let root: Root;
const sharing = createRef<ReturnType<typeof useMapLocationSharing>>();

function Probe({ canDisplay }: { canDisplay: boolean }) {
  const result = useMapLocationSharing({ enabled: true, canDisplay });
  useImperativeHandle(sharing, () => result);
  return null;
}

async function render(canDisplay = true) {
  await act(async () => root.render(createElement(Probe, { canDisplay })));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.createElement('div'));
  action = 'prompt';
  status = 'idle';
  readFlag.mockReturnValue('test');
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('exposes an eligible visitor before the tap and only requests on tap', async () => {
  await render(false);
  expect(resolveFlags).toBeUndefined();
  await render();
  act(() => resolveFlags?.());
  expect(readFlag).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS);
  });
  expect(sharing.current!.visible).toBe(false);
  expect(requestLocation).not.toHaveBeenCalled();
  expect(track).not.toHaveBeenCalled();
  sharing.current!.requestFromButton!();
  expect(requestLocation).toHaveBeenCalledWith('navigation_button');
  status = 'denied';
  await render();
  expect(sharing.current!.requestFromButton).toBeUndefined();
});

it('preserves the delayed explanation for control', async () => {
  readFlag.mockReturnValue('control');
  await render();
  act(() => resolveFlags?.('control'));
  expect(sharing.current!.requestFromButton).toBeUndefined();
  expect(sharing.current!.visible).toBe(false);
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS);
  });
  expect(sharing.current!.visible).toBe(true);
  act(() => sharing.current!.allow());
  expect(requestLocation).toHaveBeenCalledWith('soft_prompt');
});

it('falls back without enrolling late when flags stall', async () => {
  await render();
  const late = resolveFlags;
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS);
  });
  late?.();
  expect(readFlag).not.toHaveBeenCalled();
  expect(sharing.current!.visible).toBe(true);
});

it('never requests or enrolls after a denial', async () => {
  action = 'denied';
  await render();
  expect(resolveFlags).toBeUndefined();
  expect(requestLocation).not.toHaveBeenCalled();
});

it('waits for another tap after a successful location request on a previous page', async () => {
  action = 'request';
  await render();
  expect(requestLocation).not.toHaveBeenCalled();
  act(() => resolveFlags?.('test'));
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS);
  });
  expect(readFlag).not.toHaveBeenCalled();
  expect(requestLocation).not.toHaveBeenCalled();
  expect(sharing.current!.visible).toBe(false);
  sharing.current!.requestFromButton!();
  expect(requestLocation).toHaveBeenCalledExactlyOnceWith('navigation_button');
});

it.each(['control', ''])(
  'restores a previous location silently in control or inactive (%s)',
  async (variant) => {
    action = 'request';
    await render(false);
    expect(requestLocation).not.toHaveBeenCalled();
    act(() => resolveFlags?.(variant));
    await render();
    expect(readFlag).not.toHaveBeenCalled();
    expect(requestLocation).toHaveBeenCalledExactlyOnceWith('auto');
    expect(sharing.current!.requestFromButton).toBeUndefined();
  },
);

it('waits for a tap when flags time out after a previous success', async () => {
  action = 'request';
  await render();
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS);
  });
  expect(requestLocation).not.toHaveBeenCalled();
  expect(sharing.current!.requestFromButton).toBeDefined();
});

it('keeps the existing prompt without emitting an exposure for an inactive flag', async () => {
  await render();
  act(() => resolveFlags?.(''));
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS);
  });
  expect(readFlag).not.toHaveBeenCalled();
  expect(sharing.current!.visible).toBe(true);
});
