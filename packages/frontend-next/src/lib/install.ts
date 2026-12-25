import { useSyncExternalStore } from 'react';
import { track, type InstallContext } from './analytics';
import { getConsent, subscribeConsent } from './consent';
import { enqueuePostHog } from './posthog-client';
import { safeLocalStorage } from './safe-storage';
import { selectInstallGuide } from './install-guide';
import { isTelegramInAppBrowser } from './utils';

type InstallPrompt = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export const installGuide = selectInstallGuide(navigator.userAgent, isTelegramInAppBrowser);
const hiddenKey = 'installBannerHidden';
const standalone = window.matchMedia('(display-mode: standalone)');
let installed = false;
let hidden = safeLocalStorage.getItem(hiddenKey) === '1';
let prompt: InstallPrompt | undefined;
const listeners = new Set<() => void>();
function notify() {
  listeners.forEach((listener) => listener());
}

export function isStandalone() {
  return (
    standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

const firstOpenKey = 'pwaFirstOpenedAt';
const standaloneLaunch = !__CAPACITOR__ && isStandalone();
if (standaloneLaunch) track('pwa_install_standalone_launched', {});

// Record the first observable launch in this origin's storage. A pre-existing
// installation can also reach this code for the first time after an update.
function syncFirstOpen() {
  if (getConsent() !== 'granted') {
    safeLocalStorage.removeItem(firstOpenKey);
    return;
  }
  if (!standaloneLaunch) return;

  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (!ios && !/Android/.test(navigator.userAgent)) return;

  // Wait for the SDK so a blocked script or an opt-out doesn't consume the marker.
  enqueuePostHog((posthog) => {
    if (getConsent() !== 'granted' || posthog.has_opted_out_capturing()) return;
    if (safeLocalStorage.getItem(firstOpenKey) !== null) return;
    if (!safeLocalStorage.setItem(firstOpenKey, new Date().toISOString())) return;
    track('pwa_install_first_opened', { pwa_os: ios ? 'iOS' : 'Android' });
  });
}

if (!__CAPACITOR__) {
  syncFirstOpen();
  subscribeConsent(syncFirstOpen);
}

if (!__CAPACITOR__ && installGuide) {
  window.addEventListener('storage', (event) => {
    if (event.key === hiddenKey && event.newValue === '1') {
      hidden = true;
      notify();
    }
  });
  // The prompt may arrive before onboarding finishes or while the map is unmounted.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    prompt = event as InstallPrompt;
    notify();
  });
  standalone.addEventListener('change', notify);
  window.addEventListener('appinstalled', () => {
    track('pwa_install_confirmed', { guide: installGuide });
    installed = true;
    prompt = undefined;
    hideBanner();
  });
}

export function hideBanner() {
  hidden = true;
  safeLocalStorage.setItem(hiddenKey, '1');
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function requestInstall(context: InstallContext) {
  const current = prompt;
  if (!current) return;
  prompt = undefined;
  notify();
  try {
    track('pwa_install_prompt_requested', context);
    await current.prompt();
    const { outcome } = await current.userChoice;
    track(
      outcome === 'accepted' ? 'pwa_install_prompt_accepted' : 'pwa_install_prompt_dismissed',
      context,
    );
    return outcome;
  } catch {
    track('pwa_install_prompt_failed', context);
    // The browser may have revoked the prompt. The manual steps remain available.
  }
}

export function useInstall() {
  const unavailable = useSyncExternalStore(
    subscribe,
    () => __CAPACITOR__ || installed || isStandalone(),
  );
  const dismissed = useSyncExternalStore(subscribe, () => hidden);
  const canPrompt = useSyncExternalStore(subscribe, () => !!prompt);
  return { unavailable, dismissed, request: canPrompt ? requestInstall : undefined };
}
