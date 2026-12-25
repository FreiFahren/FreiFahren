// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const savePushSubscription = vi.fn();
const deletePushSubscription = vi.fn();
const fetchPushPublicKey = vi.fn();
const reportPushPresence = vi.fn();
const requestTestNotification = vi.fn();
const track = vi.fn();
const fetchUserPreferences = vi.fn();
const saveUserPreferences = vi.fn();
let sessionToken: string | undefined;

vi.mock('@/api/push-notifications', () => ({
  savePushSubscription: (...args: unknown[]) => savePushSubscription(...args),
  deletePushSubscription: (...args: unknown[]) => deletePushSubscription(...args),
  fetchPushPublicKey: (...args: unknown[]) => fetchPushPublicKey(...args),
  reportPushPresence: (...args: unknown[]) => reportPushPresence(...args),
  requestTestNotification: (...args: unknown[]) => requestTestNotification(...args),
}));

vi.mock('@/api/user-preferences', () => ({
  fetchUserPreferences: (...args: unknown[]) => fetchUserPreferences(...args),
  saveUserPreferences: (...args: unknown[]) => saveUserPreferences(...args),
}));

vi.mock('@/lib/session', () => ({
  getSessionToken: async () => sessionToken,
}));

vi.mock('@/lib/error-monitoring', () => ({ captureException: vi.fn() }));

vi.mock('@/lib/analytics', () => ({
  track: (...args: unknown[]) => track(...args),
  setPersonProperties: vi.fn(),
  setSuperProperties: vi.fn(),
}));

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device';
const KEYS = { p256dh: 'B'.padEnd(87, 'a'), auth: 'a'.repeat(22) };

type FakeSubscription = {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON: () => { endpoint: string; keys: typeof KEYS };
  unsubscribe: ReturnType<typeof vi.fn>;
};

let subscription: FakeSubscription | null;
let unsubscribe: ReturnType<typeof vi.fn>;

function makeSubscription(): FakeSubscription {
  unsubscribe = vi.fn();
  return {
    endpoint: ENDPOINT,
    options: { applicationServerKey: null },
    toJSON: () => ({ endpoint: ENDPOINT, keys: KEYS }),
    unsubscribe,
  };
}

async function loadEnabled() {
  vi.resetModules();
  vi.stubGlobal('__CAPACITOR__', false);
  Object.defineProperty(window, 'PushManager', {
    configurable: true,
    value: function PushManager() {},
  });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: { permission: 'granted', requestPermission: vi.fn() },
  });
  subscription = makeSubscription();
  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async () => subscription,
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      ready: Promise.resolve(registration),
      register: async () => registration,
    },
  });
  fetchPushPublicKey.mockResolvedValue({ publicKey: 'B'.padEnd(87, 'b') });
  savePushSubscription.mockResolvedValue({ ok: true });
  deletePushSubscription.mockResolvedValue({ ok: true });
  reportPushPresence.mockResolvedValue({ ok: true });

  const push = await import('@/lib/push-notifications');
  await vi.waitFor(() => expect(push.useNotificationSettings).toBeDefined());
  await vi.waitFor(() => {
    expect(push.currentNotificationStatus()).toBe('on');
  });
  return push;
}

beforeEach(() => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_API_URL', 'http://localhost:8787');
  track.mockReset();
  deletePushSubscription.mockReset();
  fetchUserPreferences.mockReset();
  saveUserPreferences.mockReset();
  sessionToken = undefined;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('keeps notifications on when unsubscribe throws', async () => {
  const push = await loadEnabled();
  unsubscribe.mockRejectedValue(new Error('unsubscribe failed'));

  await expect(push.disableNotifications()).resolves.toBe('failed');
  expect(push.currentNotificationStatus()).toBe('on');
  expect(deletePushSubscription).not.toHaveBeenCalled();
  expect(track).toHaveBeenCalledWith('notifications_disable_failed', {});
});

it('keeps notifications on when unsubscribe returns false', async () => {
  const push = await loadEnabled();
  unsubscribe.mockResolvedValue(false);

  await expect(push.disableNotifications()).resolves.toBe('failed');
  expect(push.currentNotificationStatus()).toBe('on');
  expect(deletePushSubscription).not.toHaveBeenCalled();
  expect(track).toHaveBeenCalledWith('notifications_disable_failed', {});
});

it('turns notifications off and deletes the server row after unsubscribe succeeds', async () => {
  const push = await loadEnabled();
  unsubscribe.mockResolvedValue(true);

  await expect(push.disableNotifications()).resolves.toBe('disabled');
  expect(push.currentNotificationStatus()).toBe('off');
  expect(deletePushSubscription).toHaveBeenCalledWith(ENDPOINT, true);
  expect(track).toHaveBeenCalledWith('notifications_disabled', {});
});

it('saves notifications that were on before signing in to the account', async () => {
  const push = await loadEnabled();
  await push.syncAccountNotificationPreference();
  expect(saveUserPreferences).not.toHaveBeenCalled();

  sessionToken = 'token';
  fetchUserPreferences.mockResolvedValue({ notificationsEnabled: null });
  await push.syncAccountNotificationPreference();
  expect(saveUserPreferences).toHaveBeenCalledExactlyOnceWith({ notificationsEnabled: true });
});

it.each([true, false])('keeps a choice the account already has (%s)', async (enabled) => {
  const push = await loadEnabled();
  sessionToken = 'token';
  fetchUserPreferences.mockResolvedValue({ notificationsEnabled: enabled });
  await push.syncAccountNotificationPreference();
  expect(saveUserPreferences).not.toHaveBeenCalled();
});

async function loadSupport(userAgent: string, maxTouchPoints = 0) {
  vi.resetModules();
  vi.stubGlobal('__CAPACITOR__', false);
  vi.stubEnv('VITE_API_URL', 'http://localhost:8787');
  Reflect.deleteProperty(window, 'PushManager');
  Reflect.deleteProperty(window, 'Notification');
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: maxTouchPoints });
  return import('@/lib/push-notifications');
}

it('asks an iPhone in the browser to install the app first', async () => {
  const push = await loadSupport(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/18.7 Mobile/15E148 Safari/604.1',
  );
  expect(push.getPushSupport()).toBe('install');
});

it('asks an iPad that calls itself a Mac to install the app first', async () => {
  const push = await loadSupport('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5);
  expect(push.getPushSupport()).toBe('install');
});

it('does not treat a desktop Mac as needing an install', async () => {
  const push = await loadSupport('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0);
  expect(push.getPushSupport()).toBe('unsupported');
});
