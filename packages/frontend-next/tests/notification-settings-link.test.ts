// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const flagOn = vi.fn();
const settings = vi.fn();
const support = vi.fn();

vi.mock('@/lib/feature-flags', () => ({
  FEATURE_FLAGS: { notifications: 'notifications' },
  useFeatureFlag: () => flagOn(),
}));

vi.mock('@/lib/push-notifications', () => ({
  getPushSupport: () => support(),
  useNotificationSettings: () => settings(),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) =>
    createElement('a', { href: '/settings/notifications' }, children),
}));

vi.mock('@/routes/_map/settings/notifications', () => ({
  Route: { to: '/settings/notifications' },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/components/notifications/notification-settings.i18n', () => ({
  NAMESPACE: 'notificationSettings',
}));

let root: Root;
let container: HTMLDivElement;

async function renderLink() {
  const { NotificationSettingsLink } =
    await import('@/components/notifications/notification-settings-link');
  await act(async () => root.render(createElement(NotificationSettingsLink)));
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  support.mockReturnValue('supported');
  settings.mockReturnValue({ enabled: false, ready: true });
  flagOn.mockReturnValue(false);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('hides the settings link when the flag is off and notifications are off', async () => {
  await renderLink();
  expect(container.querySelector('a')).toBeNull();
});

it('keeps the settings link when notifications are on even if the flag is off', async () => {
  settings.mockReturnValue({ enabled: true, ready: true });
  await renderLink();
  expect(container.querySelector('a')).not.toBeNull();
});

it('shows the settings link when the flag is on', async () => {
  flagOn.mockReturnValue(true);
  await renderLink();
  expect(container.querySelector('a')).not.toBeNull();
});
