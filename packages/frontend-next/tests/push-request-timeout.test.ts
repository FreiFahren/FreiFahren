// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/session', () => ({ getSessionToken: async () => 'token' }));

vi.mock('@/lib/error-monitoring', () => ({ captureException: vi.fn() }));

vi.mock('@/lib/analytics', () => ({
  track: vi.fn(),
  setPersonProperties: vi.fn(),
  setSuperProperties: vi.fn(),
}));

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device';
const KEYS = { p256dh: 'B'.padEnd(87, 'a'), auth: 'a'.repeat(22) };

type FakeSubscription = {
  options: { applicationServerKey: null };
  endpoint: string;
  toJSON: () => { endpoint: string; keys: typeof KEYS };
  unsubscribe: () => Promise<boolean>;
};

let subscription: FakeSubscription | null;
const unsubscribe = vi.fn(async () => {
  subscription = null;
  return true;
});
const makeSubscription = (): FakeSubscription => ({
  options: { applicationServerKey: null },
  endpoint: ENDPOINT,
  toJSON: () => ({ endpoint: ENDPOINT, keys: KEYS }),
  unsubscribe,
});
const subscribe = vi.fn();

// The request that gets no answer; it only ends if the app gives up on it.
let hanging: string | undefined;
const fetchMock = vi.fn(async (input: URL, init?: RequestInit) => {
  const request = `${init?.method ?? 'GET'} ${input.pathname}`;
  if (request !== hanging) return Response.json({ publicKey: 'B'.padEnd(87, 'b') });
  return new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
  });
});

async function loadEnabled() {
  vi.resetModules();
  vi.stubGlobal('__CAPACITOR__', false);
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(window, 'PushManager', { configurable: true, value: function () {} });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: { permission: 'granted', requestPermission: async () => 'granted' },
  });
  const registration = {
    pushManager: { getSubscription: async () => subscription, subscribe },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve(registration) },
  });
  const push = await import('@/lib/push-notifications');
  await vi.waitFor(() => expect(push.currentNotificationStatus()).toBe('on'));
  vi.useFakeTimers();
  return push;
}

beforeEach(() => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_API_URL', 'http://localhost:8787');
  subscription = makeSubscription();
  subscribe.mockReset();
  unsubscribe.mockClear();
  hanging = undefined;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  'GET /v0/notifications/public-key',
  'POST /v0/notifications/subscription',
  'POST /v0/notifications/presence',
])('can still be turned off while %s gets no answer', async (request) => {
  const push = await loadEnabled();
  hanging = request;
  if (request.endsWith('presence')) {
    await push.registerNotifications();
    push.reportAppState(true);
  } else {
    push.registerNotifications().catch(() => {});
  }

  const result = vi.fn();
  void push.disableNotifications().then(result);
  await vi.advanceTimersByTimeAsync(60_000);

  expect(result).toHaveBeenCalledWith('disabled');
});

it('gives up on an account preference that gets no answer', async () => {
  const push = await loadEnabled();
  hanging = 'PATCH /v0/preferences';
  await push.disableNotifications();

  const saved = vi.fn();
  void push.registerNotifications().then(saved);
  await vi.advanceTimersByTimeAsync(60_000);

  expect(saved).toHaveBeenCalled();
});

it('can still be turned off while the browser does not answer a subscribe', async () => {
  const push = await loadEnabled();
  subscription = null;
  subscribe.mockReturnValue(new Promise(() => {}));
  push.registerNotifications().catch(() => {});

  const result = vi.fn();
  void push.disableNotifications().then(result);
  await vi.advanceTimersByTimeAsync(60_000);

  expect(result).toHaveBeenCalledWith('disabled');
});

// Turning on gives up on a subscribe that answers only when the returned function is called.
async function enableTimedOut() {
  const push = await loadEnabled();
  await push.disableNotifications();
  unsubscribe.mockClear();
  let arrive = () => {};
  subscribe.mockReturnValueOnce(
    new Promise((resolve) => {
      arrive = () => resolve((subscription = makeSubscription()));
    }),
  );
  const enabled = push.enableNotifications();
  await vi.advanceTimersByTimeAsync(30_000);
  await expect(enabled).resolves.toBe('failed');
  return { push, arrive };
}

it('removes a subscription that arrives after turning on gave up', async () => {
  const { arrive } = await enableTimedOut();

  arrive();
  await vi.advanceTimersByTimeAsync(0);

  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(subscription).toBeNull();
});

it('does not remove the subscription of a turn on that follows a late one', async () => {
  const { push, arrive } = await enableTimedOut();
  let finishRemoval = () => {};
  unsubscribe.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRemoval = () => {
          subscription = null;
          resolve(true);
        };
      }),
  );
  subscribe.mockImplementation(async () => (subscription = makeSubscription()));
  arrive();
  await vi.advanceTimersByTimeAsync(0);

  const enabled = push.enableNotifications();
  await vi.advanceTimersByTimeAsync(0);
  finishRemoval();
  await vi.advanceTimersByTimeAsync(0);

  await expect(enabled).resolves.toBe('enabled');
  expect(subscription).not.toBeNull();
});
