import { Capacitor } from '@capacitor/core';

import { queryClient } from '@/api/queryClient';
import { track } from '@/lib/analytics';

/**
 * Native-only platform setup for the Capacitor (iOS/Android) builds; a no-op on web. Plugins are
 * lazy-imported so they stay out of the web bundle, and each step is best-effort — a failing plugin
 * call must never block startup.
 */
export async function initNativePlatform(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  try {
    // The app has no multi-field forms, so the keyboard accessory bar (the "‹ › Done" toolbar) only
    // reads as a stray dialog.
    const { Keyboard } = await import('@capacitor/keyboard');
    await Keyboard.setAccessoryBarVisible({ isVisible: false });
    const setKeyboardInset = (height: number) => {
      document.documentElement.style.setProperty('--keyboard-inset', `${height}px`);
    };
    await Keyboard.addListener('keyboardWillShow', (info) => setKeyboardInset(info.keyboardHeight));
    await Keyboard.addListener('keyboardDidShow', (info) => setKeyboardInset(info.keyboardHeight));
    await Keyboard.addListener('keyboardWillHide', () => setKeyboardInset(0));
    await Keyboard.addListener('keyboardDidHide', () => setKeyboardInset(0));
  } catch {
    /* ignore */
  }

  try {
    // Counterintuitively, Style.Dark means "light text for a dark background" — which is what our
    // dark UI needs. setBackgroundColor is a no-op on iOS but styles the Android bar.
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: '#25272b' });
  } catch {
    /* ignore */
  }

  try {
    const { App } = await import('@capacitor/app');
    await App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void queryClient.invalidateQueries();
    });
  } catch {
    /* ignore */
  }

  // AppDelegate bridges iOS's userDidTakeScreenshot notification to this window event. The current
  // route rides along automatically as posthog-js's `$pathname`.
  window.addEventListener('screenshotTaken', () => track('screenshot_taken', {}));
}

let appReadyPromise: Promise<void> | null = null;

/** Confirm an OTA bundle only after the initial route's critical JavaScript loaded successfully. */
export function notifyNativeAppReady(): Promise<void> {
  // The F-Droid build has no OTA updater: it ships its web bundle inside the APK only.
  if (!Capacitor.isPluginAvailable('CapacitorUpdater')) return Promise.resolve();
  appReadyPromise ??= import('@capgo/capacitor-updater')
    .then(({ CapacitorUpdater }) => CapacitorUpdater.notifyAppReady())
    .then(() => undefined)
    .catch(() => {});
  return appReadyPromise;
}
