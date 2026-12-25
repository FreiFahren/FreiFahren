import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import {
  clearAppBadge,
  registerNotifications,
  reportAppState,
  syncAccountNotificationPreference,
  useNotificationSettings,
} from '@/lib/push-notifications';
import { useSignedIn } from '@/lib/session';

// Lets the server see an app that ended without saying so: it stops reporting in. Swiping the app
// away on iOS ends it like this, and the server waits two minutes before it counts it as closed.
const HEARTBEAT_MS = 60_000;

/**
 * Tells the server when the app opens and closes, since notifications only arrive in the 30
 * minutes after closing it. Also clears the badge on the app icon whenever the app is opened.
 */
export function PushNotificationSync() {
  const { enabled } = useNotificationSettings();
  const { i18n } = useTranslation();
  const signedIn = useSignedIn();
  const wasSignedIn = useRef(signedIn);

  // Signing in usually happens away from the notification settings, which otherwise do this.
  useEffect(() => {
    if (enabled && signedIn && !wasSignedIn.current) void syncAccountNotificationPreference();
    wasSignedIn.current = signedIn;
  }, [enabled, signedIn]);

  useEffect(() => {
    const clearWhenVisible = () => {
      if (document.visibilityState === 'visible') clearAppBadge();
    };
    clearWhenVisible();
    document.addEventListener('visibilitychange', clearWhenVisible);
    return () => document.removeEventListener('visibilitychange', clearWhenVisible);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    registerNotifications().catch(() => {});
  }, [enabled, i18n.resolvedLanguage]);

  useEffect(() => {
    if (!enabled) return;
    const report = () => reportAppState(document.visibilityState === 'visible');
    const closed = () => reportAppState(false);
    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === 'visible') reportAppState(true);
    }, HEARTBEAT_MS);

    report();
    document.addEventListener('visibilitychange', report);
    window.addEventListener('pagehide', closed);
    window.addEventListener('online', report);
    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', report);
      window.removeEventListener('pagehide', closed);
      window.removeEventListener('online', report);
    };
  }, [enabled]);

  return null;
}
