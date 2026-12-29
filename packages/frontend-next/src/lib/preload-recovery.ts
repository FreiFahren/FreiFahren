import { safeSessionStorage } from '@/lib/safe-storage';

export const PRELOAD_RELOAD_MARK = 'ff-preload-reload';

// Match only the original rejection that reaches the route boundary.
const preloadErrors = new WeakSet<Error>();

export function isPreloadError(error: unknown): boolean {
  return error instanceof Error && preloadErrors.has(error);
}

// WebKit can reuse a failed module hint across reloads. Refresh it only on a manual retry.
let failedHint: string | undefined;

export async function retryRoute() {
  if (failedHint && navigator.onLine) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2000);
    try {
      const response = await fetch(failedHint, {
        cache: 'reload',
        redirect: 'error',
        signal: controller.signal,
      });
      if (response.ok) await response.arrayBuffer();
    } catch {
      // A newer shell can still load even if this file has been removed.
    } finally {
      window.clearTimeout(timer);
    }
  }
  window.location.reload();
}

// Fetch a fresh shell after a failed lazy import, but avoid offline and repeated reloads.
export function initPreloadRecovery(): void {
  window.addEventListener(
    'error',
    ({ target }) => {
      if (!(target instanceof HTMLLinkElement) || target.rel !== 'modulepreload') return;
      const url = new URL(target.href, location.href);
      if (url.origin === location.origin && /^\/assets\/[\w.-]+\.js$/.test(url.pathname)) {
        failedHint = url.pathname;
      }
    },
    true,
  );
  window.addEventListener('vite:preloadError', (event) => {
    if ('payload' in event && event.payload instanceof Error) preloadErrors.add(event.payload);
    // Canceling this event makes Vite resolve the import to undefined. Keep the original rejection
    // for callers to handle, even when a reload is requested but navigation has not happened yet.
    if (!navigator.onLine) return;
    const KEY = 'vite:preloadError:lastReload';
    if (Date.now() - Number(safeSessionStorage.getItem(KEY) ?? 0) < 10_000) return;
    if (window.name === PRELOAD_RELOAD_MARK) return;
    safeSessionStorage.setItem(KEY, String(Date.now()));
    window.name = PRELOAD_RELOAD_MARK;
    window.location.reload();
  });
}
