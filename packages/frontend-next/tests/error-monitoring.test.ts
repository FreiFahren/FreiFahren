import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import * as SentryReact from '@sentry/react';
import * as SentryCapacitor from '@sentry/capacitor';

import { initErrorMonitoring } from '../src/lib/error-monitoring';

vi.mock('@sentry/react', () => ({ init: vi.fn(), browserTracingIntegration: vi.fn() }));
vi.mock('@sentry/capacitor', () => ({ init: vi.fn() }));

const defaultNativeDebug = Capacitor.DEBUG;

beforeEach(() => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.org/1');
  vi.stubGlobal('__BUILD_ID__', 'test');
  vi.stubGlobal('__CAPACITOR__', false);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('window', { location: { hostname: 'berlin.freifahren.org' } });
});

afterEach(() => {
  Capacitor.DEBUG = defaultNativeDebug;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('skips Sentry on the dev server even with a configured DSN', () => {
  vi.stubEnv('DEV', true);
  initErrorMonitoring();
  expect(SentryReact.init).not.toHaveBeenCalled();
});

it.each(['localhost', 'hamburg.localhost', '127.0.0.1', '[::1]'])(
  'skips Sentry in a production web build served on %s',
  (hostname) => {
    window.location.hostname = hostname;
    initErrorMonitoring();
    expect(SentryReact.init).not.toHaveBeenCalled();
  },
);

it('initializes Sentry for the deployed web app', () => {
  initErrorMonitoring();
  expect(SentryReact.init).toHaveBeenCalledOnce();
});

it.each([true, false])(
  'respects the native debug flag (%s) on a localhost WebView',
  async (debug) => {
    vi.stubGlobal('__CAPACITOR__', true);
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true);
    window.location.hostname = 'localhost';
    Capacitor.DEBUG = debug;
    initErrorMonitoring();
    await vi.dynamicImportSettled();
    expect(SentryCapacitor.init).toHaveBeenCalledTimes(debug ? 0 : 1);
    expect(SentryReact.init).not.toHaveBeenCalled();
  },
);

it('falls back to the browser SDK in a native build without the Sentry plugin', async () => {
  vi.stubGlobal('__CAPACITOR__', true);
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
  vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(false);
  window.location.hostname = 'localhost';
  Capacitor.DEBUG = false;
  initErrorMonitoring();
  await vi.dynamicImportSettled();
  expect(SentryCapacitor.init).not.toHaveBeenCalled();
  expect(SentryReact.init).toHaveBeenCalledOnce();
});
