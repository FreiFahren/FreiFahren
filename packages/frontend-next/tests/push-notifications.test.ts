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
  savePushSubscription.mockClear();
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

it('counts a queued pair of disable requests as one opt-out', async () => {
  const push = await loadEnabled();
  unsubscribe.mockImplementation(async () => {
    subscription = null;
    return true;
  });

  await Promise.all([push.disableNotifications(), push.disableNotifications()]);

  expect(push.currentNotificationStatus()).toBe('off');
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(deletePushSubscription).toHaveBeenCalledTimes(1);
  expect(track.mock.calls.filter(([event]) => event === 'notifications_disabled')).toHaveLength(1);
});

it('retries a queued disable after the first unsubscribe fails', async () => {
  const push = await loadEnabled();
  unsubscribe.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

  await expect(
    Promise.all([push.disableNotifications(), push.disableNotifications()]),
  ).resolves.toEqual(['failed', 'disabled']);

  expect(push.currentNotificationStatus()).toBe('off');
  expect(unsubscribe).toHaveBeenCalledTimes(2);
  expect(deletePushSubscription).toHaveBeenCalledTimes(1);
  expect(track.mock.calls.filter(([event]) => event === 'notifications_disabled')).toHaveLength(1);
});

async function loadTurnedOff() {
  const push = await loadEnabled();
  unsubscribe.mockImplementation(async () => {
    subscription = null;
    return true;
  });
  await push.disableNotifications();
  const { pushManager } = await navigator.serviceWorker.ready;
  pushManager.subscribe = async () => {
    subscription = makeSubscription();
    unsubscribe.mockImplementation(async () => {
      subscription = null;
      return true;
    });
    return subscription as unknown as PushSubscription;
  };
  vi.mocked(Notification.requestPermission).mockResolvedValue('granted');
  savePushSubscription.mockReset().mockResolvedValue({ ok: true });
  deletePushSubscription.mockClear();
  return push;
}

it('removes the browser subscription when saving it fails while turning on', async () => {
  const push = await loadTurnedOff();
  savePushSubscription.mockRejectedValue(new Error('offline'));

  await expect(push.enableNotifications()).resolves.toBe('failed');

  expect(push.currentNotificationStatus()).toBe('off');
  // The next start reads an existing browser subscription as notifications being on.
  expect(subscription).toBeNull();
});

it('deletes the server row, which a failed save may still have stored', async () => {
  const push = await loadTurnedOff();
  savePushSubscription.mockRejectedValue(new Error('offline'));

  await expect(push.enableNotifications()).resolves.toBe('failed');

  expect(deletePushSubscription).toHaveBeenCalledExactlyOnceWith(ENDPOINT, true);
});

it('does not subscribe again from a save queued behind a failed turn on', async () => {
  const push = await loadTurnedOff();
  let failSave = () => {};
  savePushSubscription.mockReturnValueOnce(
    new Promise((_, reject) => {
      failSave = () => reject(new Error('offline'));
    }),
  );

  const enabled = push.enableNotifications();
  await vi.waitFor(() => expect(savePushSubscription).toHaveBeenCalled());
  // What the app does as soon as notifications read as on.
  const queued = push.registerNotifications();
  failSave();

  await expect(enabled).resolves.toBe('failed');
  await expect(queued).resolves.toBeNull();
  expect(savePushSubscription).toHaveBeenCalledTimes(1);
  expect(subscription).toBeNull();
});

// After a block was reset, the browser can still hold the subscription from before.
it('removes an older browser subscription when turning on fails before saving', async () => {
  const push = await loadTurnedOff();
  subscription = makeSubscription();
  unsubscribe.mockImplementation(async () => {
    subscription = null;
    return true;
  });
  fetchPushPublicKey.mockRejectedValueOnce(new Error('offline'));

  await expect(push.enableNotifications()).resolves.toBe('failed');

  expect(subscription).toBeNull();
  expect(deletePushSubscription).toHaveBeenCalledExactlyOnceWith(ENDPOINT, true);
});

// The person changes the permission in the system settings and returns to the app.
function returnWithPermission(permission: NotificationPermission) {
  Object.assign(Notification, { permission });
  document.dispatchEvent(new Event('visibilitychange'));
}

it('notices a permission denied while the app stays open', async () => {
  const push = await loadEnabled();

  returnWithPermission('denied');

  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('blocked'));
});

it('leaves notifications alone when the permission reads as default without a block', async () => {
  const push = await loadEnabled();

  returnWithPermission('default');
  await new Promise((resolve) => setTimeout(resolve));

  expect(push.currentNotificationStatus()).toBe('on');
});

it('turns off when a blocked permission is reset', async () => {
  const push = await loadEnabled();
  returnWithPermission('denied');
  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('blocked'));

  returnWithPermission('default');

  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('off'));
});

// A block, then a reset to "ask", then allowed, returning to the app after each step.
async function blockResetAllow(push: Awaited<ReturnType<typeof loadEnabled>>) {
  for (const [permission, status] of [
    ['denied', 'blocked'],
    ['default', 'off'],
  ] as const) {
    returnWithPermission(permission);
    await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe(status));
  }
  returnWithPermission('granted');
  await new Promise((resolve) => setTimeout(resolve));
}

it('turns back on when a reset block is allowed later', async () => {
  const push = await loadEnabled();

  await blockResetAllow(push);

  expect(push.currentNotificationStatus()).toBe('on');
});

it('stays off through a block when the person had turned notifications off', async () => {
  const push = await loadEnabled();
  unsubscribe.mockImplementation(async () => {
    subscription = null;
    return true;
  });
  await push.disableNotifications();

  await blockResetAllow(push);

  expect(push.currentNotificationStatus()).toBe('off');
});

it('rechecks the permission only after a running save', async () => {
  const push = await loadEnabled();
  let finishSave = () => {};
  savePushSubscription.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSave = () => resolve({ ok: true });
    }),
  );
  const saving = push.registerNotifications();
  await vi.waitFor(() => expect(savePushSubscription).toHaveBeenCalled());

  returnWithPermission('denied');
  await new Promise((resolve) => setTimeout(resolve));
  expect(push.currentNotificationStatus()).toBe('on');

  finishSave();
  await saving;
  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('blocked'));
});

it('notices a permission allowed again while the app stays open', async () => {
  const push = await loadEnabled();
  returnWithPermission('denied');
  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('blocked'));

  returnWithPermission('granted');

  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('on'));
});

it('stays off when a permission is allowed again without a subscription', async () => {
  const push = await loadEnabled();
  returnWithPermission('denied');
  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('blocked'));
  subscription = null;

  returnWithPermission('granted');

  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('off'));
});

it('drops the hint about a failed turn off once a block has passed', async () => {
  const push = await loadEnabled();
  let disableFailed = false;
  const { createElement, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  function Probe() {
    disableFailed = push.useNotificationSettings().disableFailed;
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  unsubscribe.mockRejectedValue(new Error('unsubscribe failed'));
  await push.disableNotifications();

  returnWithPermission('denied');
  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('blocked'));
  returnWithPermission('granted');
  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('on'));

  await vi.waitFor(() => expect(disableFailed).toBe(false));
  root.unmount();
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
