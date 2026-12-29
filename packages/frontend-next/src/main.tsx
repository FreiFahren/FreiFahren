import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createRouter } from '@tanstack/react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { get, set, del } from 'idb-keyval';
import { registerSW } from 'virtual:pwa-register';
import { queryClient, PERSISTED_CACHE_MAX_AGE } from './api/queryClient';
import { capturePageview, track } from './lib/analytics';
import { getConsent, syncConsentToPostHog } from './lib/consent';
import { loadPostHog, setPostHogFlagAccount } from './lib/posthog-client';
import { getSessionAccountId, refreshSessionAccount } from './lib/session';
import { initErrorMonitoring } from './lib/error-monitoring';
import { initNativePlatform } from './lib/native';
import { initPreloadRecovery, PRELOAD_RELOAD_MARK } from './lib/preload-recovery';
import { isTelegramInAppBrowser } from './lib/utils';
import './lib/i18n';
import { RouteError } from './components/route-error';
import './lib/install';
import './lib/notification-prompt';
import { routeTree } from './routeTree.gen';
import './index.css';

// Initialize error monitoring before anything else renders so errors during startup are captured.
initErrorMonitoring();

void initNativePlatform();

// vite-plugin-pwa's registration API catches failures (bots, crawlers, locked-down WebViews). Keep
// checking after the app returns online or to the foreground so an installed PWA does not keep a
// suspended shell indefinitely. A new worker activates and reloads once so returning users do not
// remain on an old release after a deployment.
if (!__CAPACITOR__ && 'serviceWorker' in navigator) {
  if (isTelegramInAppBrowser) {
    const TELEGRAM_SW_CLEAR_MARK = 'ff-tg-sw-cleared';
    void navigator.serviceWorker
      .getRegistrations()
      .then((registrations) =>
        Promise.all(registrations.map((registration) => registration.unregister())),
      )
      .then(() => caches.keys())
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => {
        if (!navigator.serviceWorker.controller) return;
        if (window.name === TELEGRAM_SW_CLEAR_MARK) return;
        window.name = TELEGRAM_SW_CLEAR_MARK;
        window.location.reload();
      })
      .catch(() => {});
  } else {
    registerSW({
      onRegisteredSW: (_swUrl, registration) => {
        if (!registration) return;

        // The install page is not controlled yet, so its navigation cannot populate the runtime cache.
        // Seed the shell once while online to retain the first offline cold start.
        void navigator.serviceWorker.ready
          .then(async () => {
            const appShell = await caches.open('app-shell');
            if (!(await appShell.match('/'))) await appShell.add('/');
          })
          .catch(() => {});

        const update = () => {
          void registration.update().catch(() => {});
        };

        window.addEventListener('online', update);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') update();
        });
      },
      onRegisterError: () => {},
    });
  }
}

initPreloadRecovery();

// Persist the React Query cache to IndexedDB so the last-known transit data, reports, and risk
// survive a cold start with no network — the user opens the app in a tunnel and still sees the
// map populated. IndexedDB (not localStorage) because the transit-segments GeoJSON can exceed the
// ~5 MB localStorage quota. A restore is not a fetch, so it never triggers the "Reports updated"
// toast (see useReportsRefreshSignal); the background refetch fires it only when it actually
// succeeds online.
const IDB_TIMEOUT_MS = 1500;

function withTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const id = window.setTimeout(() => resolve(fallback), IDB_TIMEOUT_MS);
    promise.then(
      (value) => {
        window.clearTimeout(id);
        resolve(value);
      },
      () => {
        window.clearTimeout(id);
        resolve(fallback);
      },
    );
  });
}

const persister = createAsyncStoragePersister({
  key: 'freifahren-query-cache',
  storage: {
    getItem: (k) =>
      withTimeout(
        get<string>(k).then((v) => v ?? null),
        null,
      ),
    setItem: (k, v) => withTimeout(set(k, v), undefined),
    removeItem: (k) => withTimeout(del(k), undefined),
  },
});

// Set by push-sw.js when a tapped notification had to start the app.
const openedBy = new URL(window.location.href);
const notificationKind = openedBy.searchParams.get('notification');
if (notificationKind !== null) {
  track('notification_opened', {
    kind: notificationKind === 'test' ? 'test' : 'report',
    app_running: false,
  });
  openedBy.searchParams.delete('notification');
  window.history.replaceState(window.history.state, '', openedBy);
}

// 'viewport' preloads each <Link>'s route (chunk + loader data) once it's on screen via an
// IntersectionObserver — so the pages reachable from the current view warm in the background
const router = createRouter({
  routeTree,
  defaultPreload: 'viewport',
  defaultErrorComponent: RouteError,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

// Sent by push-sw.js when a notification is tapped while the app is open.
if (!__CAPACITOR__ && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (typeof data !== 'object' || data === null) return;
    if (!('type' in data) || data.type !== 'open-path') return;
    if (!('path' in data) || typeof data.path !== 'string') return;
    router.history.push(data.path);
    track('notification_opened', {
      kind: 'kind' in data && data.kind === 'test' ? 'test' : 'report',
      app_running: true,
    });
  });
}

// Pageviews are captured here manually (PostHog's automatic capture is off). Module scope, not an
// effect, so StrictMode doesn't double-subscribe; the href dedupe drops redundant resolves
// (search-only navigations, StrictMode re-runs).
let lastPageviewHref: string | null = null;
router.subscribe('onResolved', ({ toLocation }) => {
  if (toLocation.href === lastPageviewHref) return;
  lastPageviewHref = toLocation.href;
  capturePageview(toLocation.href);
});

const routes = <RouterProvider router={router} />;

const persistedApp = (
  <PersistQueryClientProvider
    client={queryClient}
    // On a PWA cold start the cache is rehydrated from IndexedDB with each query's original
    // `dataUpdatedAt`, so a reload within `staleTime` would serve a stale snapshot with no
    // network request. `onSuccess` fires after restore but while queries are still paused
    // (`isRestoring`), so invalidating here only marks them stale — no fetch yet. When the
    // queries unpause, the default staleness-gated `refetchOnMount` fires exactly one deduped
    // refetch per key, regardless of how many observers mount. This is stale-while-revalidate
    // without the per-observer fan-out that `refetchOnMount: 'always'` would cause.
    onSuccess={() => {
      // Historical windows can keep their normal staleTime across launches.
      void queryClient.invalidateQueries({
        predicate: (query) => query.meta?.refetchOnRestore !== false,
      });
    }}
    persistOptions={{
      persister,
      // persisted cache from an older build so a changed query shape can't hydrate incompatibly.
      maxAge: PERSISTED_CACHE_MAX_AGE,
      buster: __BUILD_ID__,
      dehydrateOptions: {
        // Persist any query that holds data, not just status==='success' (the default). When a
        // user is offline, the periodic refetch fails and React Query demotes the query to
        // 'error' while keeping its last data in memory — the success-only default would then
        // refuse to persist it and overwrite the good snapshot with an empty one, so the data
        // would vanish after a couple of reloads. Keying on `data` keeps the last-known reports/
        // risk/transit across cold starts; once back online the refetch succeeds and refreshes.
        shouldDehydrateQuery: (query) =>
          query.meta?.persist !== false && query.state.data !== undefined,
      },
    }}
  >
    {routes}
  </PersistQueryClientProvider>
);

const app = (
  <StrictMode>
    {isTelegramInAppBrowser ? (
      <QueryClientProvider client={queryClient}>{routes}</QueryClientProvider>
    ) : (
      persistedApp
    )}
  </StrictMode>
);

createRoot(document.getElementById('root')!).render(app);

// Load PostHog when the main thread is idle, off the critical render path. Calls made before it
// resolves are buffered; syncConsentToPostHog reapplies the stored choice once it's initialized.
const onIdle = (cb: () => void) => {
  // eslint-disable-next-line compat/compat -- Safari 15 uses the timer fallback below.
  const requestIdle = window.requestIdleCallback;
  return typeof requestIdle === 'function'
    ? requestIdle.call(window, cb)
    : window.setTimeout(cb, 1);
};
onIdle(() => {
  if (window.name === PRELOAD_RELOAD_MARK) window.name = '';
  setPostHogFlagAccount(getSessionAccountId());
  void refreshSessionAccount();
  void loadPostHog(getConsent() === 'granted').then(syncConsentToPostHog);
});
