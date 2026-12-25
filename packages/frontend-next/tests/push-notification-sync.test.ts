// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const syncAccount = vi.fn(async () => {});
let signedIn = false;
const listeners = new Set<() => void>();
const setSignedIn = (next: boolean) => {
  signedIn = next;
  for (const listener of listeners) listener();
};

vi.mock('@/lib/push-notifications', () => ({
  clearAppBadge: vi.fn(),
  registerNotifications: async () => null,
  reportAppState: vi.fn(),
  syncAccountNotificationPreference: () => syncAccount(),
  useNotificationSettings: () => ({ enabled: true }),
}));
vi.mock('@/lib/session', () => ({
  useSignedIn: () =>
    useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => signedIn,
    ),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: 'de' } }),
}));

it('syncs the account when the rider signs in, but not on every start', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { PushNotificationSync } =
    await import('../src/components/notifications/push-notification-sync');
  const start = async () => {
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(PushNotificationSync)));
    return root;
  };

  const root = await start();
  expect(syncAccount).not.toHaveBeenCalled();
  await act(async () => setSignedIn(true));
  expect(syncAccount).toHaveBeenCalledOnce();
  await act(async () => root.unmount());

  const restarted = await start();
  expect(syncAccount).toHaveBeenCalledOnce();
  await act(async () => restarted.unmount());
  vi.unstubAllGlobals();
});
