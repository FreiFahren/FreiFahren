export function shouldShowAccountRestoreHint({
  ready,
  signedIn,
  accountWantsNotifications,
  deviceEnabled,
  permissionDenied,
}: {
  // Until the browser subscription is checked, deviceEnabled can read false on a subscribed device.
  ready: boolean;
  signedIn: boolean;
  accountWantsNotifications: boolean;
  deviceEnabled: boolean;
  permissionDenied: boolean;
}): boolean {
  return ready && signedIn && accountWantsNotifications && !deviceEnabled && !permissionDenied;
}
