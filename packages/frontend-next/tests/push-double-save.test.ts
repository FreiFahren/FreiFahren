// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchPushPublicKey: vi.fn(),
  savePushSubscription: vi.fn(),
  deletePushSubscription: vi.fn(),
  reportPushPresence: vi.fn(),
  requestTestNotification: vi.fn(),
}));

vi.mock('@/api/push-notifications', () => api);
vi.mock('@/lib/session', () => ({
  getSessionToken: async () => undefined,
  useSignedIn: () => false,
}));
vi.mock('@/lib/error-monitoring', () => ({ captureException: vi.fn() }));
vi.mock('@/lib/analytics', () => ({
  track: vi.fn(),
  setPersonProperties: vi.fn(),
  setSuperProperties: vi.fn(),
}));

const KEYS = { p256dh: 'B'.padEnd(87, 'a'), auth: 'a'.repeat(22) };

type FakeSubscription = {
  options: { applicationServerKey: null };
  toJSON: () => { endpoint: string; keys: typeof KEYS };
  unsubscribe: () => Promise<boolean>;
};
let subscription: FakeSubscription | null;
const makeSubscription = (): FakeSubscription => ({
  options: { applicationServerKey: null },
  toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/device', keys: KEYS }),
  unsubscribe: async () => {
    subscription = null;
    return true;
  },
});

// Long enough for React to run its effects while a request is still on its way.
const answer = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 20));
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

let root: Root;

async function start(on: boolean) {
  subscription = on ? makeSubscription() : null;
  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async () => (subscription = makeSubscription()),
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve(registration) },
  });
  const push = await import('@/lib/push-notifications');
  const { i18n } = await import('@/lib/i18n');
  // Without any translations i18next resolves no language.
  for (const language of ['de', 'en']) i18n.addResourceBundle(language, 'test', { test: 'test' });
  await i18n.changeLanguage('en');
  const { PushNotificationSync } =
    await import('../src/components/notifications/push-notification-sync');
  root = createRoot(document.createElement('div'));
  // Without act, effects run when they would in the browser.
  root.render(createElement(PushNotificationSync));
  await settle();
  return { push, i18n };
}

const savedLanguages = () => api.savePushSubscription.mock.calls.map(([saved]) => saved.language);

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('__CAPACITOR__', false);
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_API_URL', 'http://localhost:8787');
  Object.defineProperty(window, 'PushManager', { configurable: true, value: function () {} });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: { permission: 'granted', requestPermission: async () => 'granted' },
  });
  for (const mock of Object.values(api)) mock.mockReset().mockImplementation(() => answer({}));
  api.fetchPushPublicKey.mockImplementation(() => answer({ publicKey: 'B'.padEnd(87, 'b') }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('saves once when notifications are turned on', async () => {
  const { push } = await start(false);

  await expect(push.enableNotifications()).resolves.toBe('enabled');
  await settle();

  expect(api.savePushSubscription).toHaveBeenCalledOnce();
  expect(api.fetchPushPublicKey).toHaveBeenCalledOnce();
});

it('saves at app start and again when the language changes', async () => {
  const { i18n } = await start(true);
  expect(savedLanguages()).toEqual(['en']);

  await i18n.changeLanguage('de');
  await settle();

  expect(savedLanguages()).toEqual(['en', 'de']);
});

it('saves the new language when it changes while turning on', async () => {
  const { push, i18n } = await start(false);
  api.savePushSubscription.mockImplementationOnce(
    () => new Promise((resolve) => setTimeout(resolve, 60)),
  );

  const enabled = push.enableNotifications();
  await vi.waitFor(() => expect(api.savePushSubscription).toHaveBeenCalled());
  await i18n.changeLanguage('de');
  await enabled;
  await settle();

  expect(savedLanguages()).toEqual(['en', 'de']);
});

it('saves once for each turn on', async () => {
  const { push } = await start(false);

  await push.enableNotifications();
  await settle();
  await push.disableNotifications();
  await settle();
  await push.enableNotifications();
  await settle();

  expect(api.savePushSubscription).toHaveBeenCalledTimes(2);
});

it('still saves again after a failed save when the server does not know the device', async () => {
  const { HttpError } = await import('@/api/client');
  api.savePushSubscription.mockRejectedValueOnce(new Error('offline'));
  api.reportPushPresence.mockRejectedValueOnce(new HttpError('/presence', 404));

  await start(true);

  expect(api.savePushSubscription).toHaveBeenCalledTimes(2);
});

it('tries again when the save of turning on failed before it reached the server', async () => {
  const { push } = await start(false);
  api.fetchPushPublicKey.mockRejectedValueOnce(new Error('offline'));

  await expect(push.enableNotifications()).resolves.toBe('failed');
  await expect(push.enableNotifications()).resolves.toBe('enabled');
  await settle();

  expect(api.savePushSubscription).toHaveBeenCalledOnce();
});
