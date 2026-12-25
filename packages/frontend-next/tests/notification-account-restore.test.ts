import { expect, it } from 'vitest';

import { shouldShowAccountRestoreHint } from '../src/lib/notification-account-restore';

const base = {
  ready: true,
  signedIn: true,
  accountWantsNotifications: true,
  deviceEnabled: false,
  permissionDenied: false,
};

it('shows the restore hint when the account wants notifications and this device does not', () => {
  expect(shouldShowAccountRestoreHint(base)).toBe(true);
});

it.each([
  ['the device state is not known yet', { ready: false }],
  ['signed out', { signedIn: false }],
  ['the account never asked for notifications', { accountWantsNotifications: false }],
  ['this device is already subscribed', { deviceEnabled: true }],
  ['permission is denied', { permissionDenied: true }],
])('hides the restore hint when %s', (_reason, patch) => {
  expect(shouldShowAccountRestoreHint({ ...base, ...patch })).toBe(false);
});
