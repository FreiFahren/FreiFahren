// Every browser API here is behind getPushSupport(), which older browsers fail.
/* eslint-disable compat/compat */
import { useSyncExternalStore } from 'react';

import type { PushSubscriptionInput } from '@freifahren/contracts/push-notifications';

import { HttpError } from '@/api/client';
import {
  deletePushSubscription,
  fetchPushPublicKey,
  reportPushPresence,
  requestTestNotification,
  savePushSubscription,
} from '@/api/push-notifications';
import { fetchUserPreferences, saveUserPreferences } from '@/api/user-preferences';
import { setPersonProperties, setSuperProperties, track } from '@/lib/analytics';
import { captureException } from '@/lib/error-monitoring';
import { i18n } from '@/lib/i18n';
import { getSessionToken } from '@/lib/session';
import { isTelegramInAppBrowser } from '@/lib/utils';

// 'install' is iOS, where only an app on the Home Screen may send notifications.
export type PushSupport = 'supported' | 'install' | 'unsupported';

export type NotificationStatus = 'on' | 'off' | 'blocked' | 'install_required' | 'unsupported';

type State = {
  enabled: boolean;
  saveFailed: boolean;
  disableFailed: boolean;
  // The user or the system refuses notifications, and only the browser or system settings undo it.
  blocked: boolean;
  ready: boolean;
  accountWantsNotifications: boolean;
};

const SERVICE_WORKER_TIMEOUT_MS = 10_000;
const SUBSCRIBE_TIMEOUT_MS = 30_000;
// Shared with public/push-sw.js, which raises the badge.
const BADGE_CACHE = 'push-badge';

export function getPushSupport(): PushSupport {
  if (__CAPACITOR__ || isTelegramInAppBrowser) return 'unsupported';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
    return 'supported';
  }
  const isIos =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return isIos ? 'install' : 'unsupported';
}

const support = getPushSupport();
const permission = () => (support === 'supported' ? Notification.permission : 'default');

let state: State = {
  enabled: false,
  saveFailed: false,
  disableFailed: false,
  blocked: permission() === 'denied',
  ready: support !== 'supported',
  accountWantsNotifications: false,
};

const listeners = new Set<() => void>();

export const currentNotificationStatus = () => statusOf(state);

function statusOf({ enabled, blocked }: State): NotificationStatus {
  if (support === 'install') return 'install_required';
  if (support === 'unsupported') return 'unsupported';
  if (blocked) return 'blocked';
  return enabled ? 'on' : 'off';
}

// Lets every event be split by whether the person has notifications on.
function recordStatus(): void {
  const notifications_status = currentNotificationStatus();
  setSuperProperties({ notifications_status });
  setPersonProperties({ notifications_status });
}
if (state.ready) recordStatus();

function setState(patch: Partial<State>): void {
  state = { ...state, ...patch };
  if ('enabled' in patch || 'blocked' in patch || 'ready' in patch) recordStatus();
  for (const listener of listeners) listener();
}

export function useNotificationSettings(): State {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  // The dev server has no service worker of its own, and this one caches nothing.
  if (import.meta.env.DEV) await navigator.serviceWorker.register('/push-sw.js');
  // `ready` waits forever when registering the service worker failed.
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => {
      window.setTimeout(
        () => reject(new Error('No active service worker')),
        SERVICE_WORKER_TIMEOUT_MS,
      );
    }),
  ]);
}

const toBase64Url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');

type Device = Pick<PushSubscriptionInput, 'endpoint' | 'keys'>;
// Known after the first save, so closing the app can report in without waiting for anything.
let device: Device | null = null;

// The browser's push service may never answer, and every later save would wait for it.
function subscribeWithTimeout(
  pushManager: PushManager,
  options: PushSubscriptionOptionsInit,
): Promise<PushSubscription> {
  const pending = pushManager.subscribe(options);
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(new Error('Push subscribe timed out'));
      // A late subscription must not turn notifications back on at the next start.
      // Queued, so a turn on in the meantime cannot reuse a subscription that is being removed.
      pending
        .then((late) => enqueue(async () => !state.enabled && (await late.unsubscribe())))
        .catch(() => {});
    }, SUBSCRIBE_TIMEOUT_MS);
    pending.then(resolve, reject).finally(() => window.clearTimeout(timeout));
  });
}

async function subscribeDevice(): Promise<Device> {
  const { publicKey } = await fetchPushPublicKey();
  if (publicKey === null) throw new Error('Push notifications are not configured');

  const { pushManager } = await getRegistration();
  let subscription = await pushManager.getSubscription();
  // New server keys invalidate the old subscription.
  const key = subscription?.options.applicationServerKey;
  if (subscription && key && toBase64Url(key) !== publicKey) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await subscribeWithTimeout(pushManager, {
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys) throw new Error('Incomplete push subscription');
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

async function restoreEnabled(): Promise<void> {
  if (support !== 'supported') return;
  const blocked = permission() === 'denied';
  if (permission() !== 'granted') {
    if (blocked) {
      try {
        const { pushManager } = await getRegistration();
        if (state.ready) return;
        if ((await pushManager.getSubscription()) !== null) {
          track('notifications_permission_revoked', {});
        }
      } catch {
        if (state.ready) return;
      }
    }
    if (!state.ready) setState({ enabled: false, blocked, ready: true });
    return;
  }
  try {
    const { pushManager } = await getRegistration();
    if (state.ready) return;
    const subscription = await pushManager.getSubscription();
    if (state.ready) return;
    if (subscription) {
      const { endpoint, keys } = subscription.toJSON();
      if (endpoint && keys) device = { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
    }
    setState({ enabled: subscription !== null, blocked: false, ready: true });
  } catch {
    if (!state.ready) setState({ enabled: false, ready: true });
  }
}
const restoring = restoreEnabled();

let loadedPreferenceToken: string | undefined;

export async function syncAccountNotificationPreference(): Promise<void> {
  const token = await getSessionToken();
  if (token === undefined) {
    loadedPreferenceToken = undefined;
    if (state.accountWantsNotifications) setState({ accountWantsNotifications: false });
    return;
  }
  if (loadedPreferenceToken === token) return;
  loadedPreferenceToken = token;
  try {
    const { notificationsEnabled } = await fetchUserPreferences();
    if ((await getSessionToken()) !== token) return;
    setState({ accountWantsNotifications: notificationsEnabled === true });
    await restoring;
    // Turned on before signing in. A choice the account already has is left alone.
    if (notificationsEnabled === null && state.enabled) await rememberAccountPreference(true);
  } catch (error) {
    if (loadedPreferenceToken === token) loadedPreferenceToken = undefined;
    // An expired session is not an error; the sign-in flow handles it.
    if (!(error instanceof HttpError && error.status === 401)) captureException(error);
  }
}

const subscriptionFor = (current: Device): PushSubscriptionInput => ({
  ...current,
  language: i18n.resolvedLanguage === 'de' ? 'de' : 'en',
});

// Saves run one after another, so an older state never lands last.
let lastTask: Promise<unknown> = Promise.resolve();

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const task = lastTask.then(work);
  lastTask = task.catch(() => {});
  return task;
}

// Queued with the device saves, so switching on, off and on again reaches the account in that order.
function rememberAccountPreference(enabled: boolean): Promise<void> {
  return enqueue(async () => {
    if ((await getSessionToken()) === undefined) return;
    try {
      await saveUserPreferences({ notificationsEnabled: enabled });
      setState({ accountWantsNotifications: enabled });
    } catch (error) {
      captureException(error);
    }
  });
}

// Replaced by every successful save, so a waiting one can tell that it has been overtaken.
let lastSave: { language: PushSubscriptionInput['language'] } | null = null;

async function register(): Promise<Device | null> {
  if (!state.enabled) return null;
  try {
    device = await subscribeDevice();
    const subscription = subscriptionFor(device);
    await savePushSubscription(subscription);
    lastSave = { language: subscription.language };
    setState({ saveFailed: false });
    return device;
  } catch (error) {
    setState({ saveFailed: true });
    throw error;
  }
}

export function registerNotifications(): Promise<Device | null> {
  const saveWhenAsked = lastSave;
  return enqueue(async () => {
    // Turning on saves, and so does the app reacting to it: one request covers both.
    if (
      lastSave !== saveWhenAsked &&
      device &&
      lastSave?.language === subscriptionFor(device).language
    ) {
      return device;
    }
    return register();
  });
}

// The system settings can change the permission while the app stays in memory. Only a block or its
// end counts: 'default' on resume is not known to be reliable, and the next start handles a reset.
let resetAfterBlock = false;
async function recheckPermission(): Promise<void> {
  const denied = permission() === 'denied';
  const allowedAfterReset = resetAfterBlock && permission() === 'granted';
  if (!state.ready || (denied === state.blocked && !allowedAfterReset)) return;
  if (denied) {
    device = null;
    setState({ enabled: false, blocked: true, disableFailed: false });
    return;
  }
  const wasBlocked = state.blocked;
  let subscription: PushSubscription | null = null;
  if (permission() === 'granted') {
    const { pushManager } = await getRegistration();
    subscription = await pushManager.getSubscription();
    // Turned on or blocked again in the meantime.
    if (state.enabled || state.blocked !== wasBlocked || permission() === 'denied') return;
  }
  resetAfterBlock = permission() === 'default';
  setState({ enabled: subscription !== null, blocked: false });
}
if (support === 'supported') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') enqueue(recheckPermission).catch(() => {});
  });
}

async function sendPresence(appOpen: boolean, at: number, keepalive: boolean): Promise<void> {
  if (!state.enabled) return;
  if (device === null) await register();
  if (device === null) return;
  try {
    await reportPushPresence({ endpoint: device.endpoint, appOpen, at }, keepalive);
    setState({ saveFailed: false });
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 404) {
      setState({ saveFailed: true });
      throw error;
    }
    await register();
    if (device === null) return;
    await reportPushPresence({ endpoint: device.endpoint, appOpen, at }, keepalive);
    setState({ saveFailed: false });
  }
}

/** Tells the server whether the app is open. Notifications arrive for 30 minutes after closing. */
export function reportAppState(appOpen: boolean): void {
  if (!state.enabled) return;
  const at = Date.now();
  // A closing app may get no time for more than one request.
  if (!appOpen && device) {
    sendPresence(false, at, true).catch(() => {});
    return;
  }
  enqueue(() => sendPresence(appOpen, at, false)).catch(() => {});
}

// A browser subscription left behind reads as notifications being on at the next start.
async function removeUnsavedSubscription(): Promise<void> {
  // Without a device the save failed early, but the browser may hold an older subscription.
  let endpoint = device?.endpoint;
  device = null;
  try {
    const { pushManager } = await getRegistration();
    const subscription = await pushManager.getSubscription();
    endpoint ??= subscription?.endpoint;
    if (subscription !== null && !(await subscription.unsubscribe())) return;
    // A save that failed here may still have reached the server.
    if (endpoint !== undefined) deletePushSubscription(endpoint, true).catch(() => {});
  } catch (error) {
    captureException(error);
  }
}

// One queued task, so no later save runs before the failed one is undone.
function registerOrUndo(): Promise<void> {
  return enqueue(async () => {
    try {
      await register();
    } catch (error) {
      setState({ enabled: false, saveFailed: false });
      await removeUnsavedSubscription();
      throw error;
    }
  });
}

// Has to be called straight from a tap: Safari only asks for the permission then.
export async function enableNotifications(): Promise<'enabled' | 'denied' | 'failed'> {
  track('notifications_enable_clicked', {});
  // A new choice by the person replaces what a block had interrupted.
  resetAfterBlock = false;
  const answer = await Notification.requestPermission();
  setState({ blocked: answer === 'denied', ready: true });
  if (answer !== 'granted') {
    track('notifications_enable_failed', { reason: 'denied' });
    return 'denied';
  }

  setState({ enabled: true, ready: true });
  try {
    await registerOrUndo();
    reportAppState(document.visibilityState === 'visible');
    track('notifications_enabled', {});
    void rememberAccountPreference(true);
    return 'enabled';
  } catch {
    track('notifications_enable_failed', { reason: 'error' });
    return 'failed';
  }
}

async function disable(): Promise<'disabled' | 'failed'> {
  // A previous request in the queue may already have turned notifications off.
  if (state.ready && !state.enabled) return 'disabled';
  setState({ disableFailed: false });
  try {
    const { pushManager } = await getRegistration();
    const subscription = await pushManager.getSubscription();
    if (subscription !== null && !(await subscription.unsubscribe())) {
      throw new Error('Push subscription could not be removed');
    }
    const endpoint = subscription?.endpoint ?? device?.endpoint;
    device = null;
    setState({ enabled: false, saveFailed: false, disableFailed: false, ready: true });
    track('notifications_disabled', {});
    void rememberAccountPreference(false);
    if (endpoint !== undefined) deletePushSubscription(endpoint, true).catch(() => {});
    return 'disabled';
  } catch {
    setState({ enabled: true, disableFailed: true, ready: true });
    track('notifications_disable_failed', {});
    return 'failed';
  }
}

export function disableNotifications(): Promise<'disabled' | 'failed'> {
  return enqueue(disable);
}

export async function sendTestNotification(): Promise<void> {
  try {
    const saved = await registerNotifications();
    if (saved !== null) await requestTestNotification(subscriptionFor(saved));
    track('notifications_test_sent', { ok: true });
  } catch (error) {
    track('notifications_test_sent', { ok: false });
    throw error;
  }
}

/** The badge counts notifications since the app was last open, so opening it clears the count. */
export function clearAppBadge(): void {
  if (!('clearAppBadge' in navigator)) return;
  navigator.clearAppBadge().catch(() => {});
  caches.delete(BADGE_CACHE).catch(() => {});
}
