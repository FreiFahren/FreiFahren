// @vitest-environment happy-dom
import { act, createElement, createRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useMapLocationSharing } from '@/hooks/use-location-sharing';
import { LOCATION_PROMPT_DELAY_MS } from '@/lib/location-prompt';

const requestLocation = vi.fn();
const track = vi.fn();
let action: 'request' | 'denied' | 'prompt';

vi.mock('@/lib/analytics', () => ({ track: (...args: unknown[]) => track(...args) }));
vi.mock('@/contexts/Geolocation.context', () => ({
  useGeolocation: () => ({ position: null, requestLocation, status: 'idle' }),
}));
vi.mock('@/lib/location-prompt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/location-prompt')>()),
  getLocationSharingAction: async () => action,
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
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('waits for the delay and asks for location only after approval', async () => {
  await render();
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS - 1);
  });
  expect(sharing.current!.visible).toBe(false);
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(sharing.current!.visible).toBe(true);
  expect(requestLocation).not.toHaveBeenCalled();
  act(() => sharing.current!.allow());
  expect(requestLocation).toHaveBeenCalledExactlyOnceWith('soft_prompt');
  expect(sharing.current!.visible).toBe(false);
});

it('waits for an unobstructed map before showing the explanation', async () => {
  await render(false);
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS);
  });
  expect(sharing.current!.visible).toBe(false);
  await render();
  expect(sharing.current!.visible).toBe(true);
  expect(track).toHaveBeenCalledExactlyOnceWith('location_prompt_shown', { source: 'map' });
});

it('does not ask after a denial', async () => {
  action = 'denied';
  await render();
  act(() => {
    vi.advanceTimersByTime(LOCATION_PROMPT_DELAY_MS);
  });
  expect(requestLocation).not.toHaveBeenCalled();
  expect(sharing.current!.visible).toBe(false);
});

it('restores a previous location immediately and only once', async () => {
  action = 'request';
  await render(false);
  await render();
  expect(requestLocation).toHaveBeenCalledExactlyOnceWith('auto');
  expect(sharing.current!.visible).toBe(false);
});
