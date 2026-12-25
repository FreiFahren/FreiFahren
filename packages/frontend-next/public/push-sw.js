// Push handlers, imported into the generated service worker (see vite.config.ts). It is served as
// is, without a build step, so it has to stay within what the oldest supported browsers understand.

// Shared with src/lib/push-notifications.ts, which clears the badge when the app opens.
var BADGE_CACHE = 'push-badge';
var BADGE_KEY = '/push-badge-count';

var badgeUpdates = Promise.resolve();

// The badge on the app icon counts the notifications since the app was last opened.
function raiseBadge(by) {
  if (!('setAppBadge' in self.navigator)) return Promise.resolve();
  var update = badgeUpdates.then(function () {
    return caches.open(BADGE_CACHE).then(function (cache) {
      return cache.match(BADGE_KEY).then(function (stored) {
        return (stored ? stored.text() : Promise.resolve('0')).then(function (text) {
          var count = Number(text) + (by > 0 ? by : 1);
          return cache.put(BADGE_KEY, new Response(String(count))).then(function () {
            return self.navigator.setAppBadge(count);
          });
        });
      });
    });
  });
  badgeUpdates = update.catch(function () {});
  return update.catch(function () {});
}

self.addEventListener('push', function (event) {
  // Browsers withdraw the permission if a push shows nothing, so this always shows one.
  var message = { title: 'FreiFahren' };
  try {
    if (event.data) message = event.data.json();
  } catch (error) {}
  var notification = {
    body: message.body,
    tag: message.tag,
    timestamp: message.timestamp,
    icon: '/pwa-192x192.png',
    // Android shows only the shape of this one, in the status bar.
    badge: '/notification-badge.png',
    data: { path: message.path, kind: message.tag === 'test' ? 'test' : 'report' },
  };
  if (message.tag) notification.renotify = true;
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(message.title, notification),
      raiseBadge(message.count),
    ]),
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var data = event.notification.data || {};
  var path = data.path || '/';
  var kind = data.kind || 'report';
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(function (windows) {
      var client = windows[0];
      if (!client) {
        // Read and removed by main.tsx, which counts how often notifications bring people back.
        return self.clients.openWindow(
          path + (path.indexOf('?') < 0 ? '?' : '&') + 'notification=' + kind,
        );
      }
      // The app navigates itself, which keeps the loaded map instead of reloading the page.
      client.postMessage({ type: 'open-path', path: path, kind: kind });
      return client.focus();
    }),
  );
});
