// trippy's service worker — push delivery ONLY (WP-A2 phase 1).
//
// There is deliberately NO fetch handler in this file. The app's caching,
// auth and stale-chunk-recovery (F-181) invariants hold BY CONSTRUCTION when
// no request ever passes through service-worker code — a fetch handler is the
// delicate piece, and this file refuses to have one. The Android road's WP-1
// will add the offline `navigate` handler here later, inside its own
// blast-radius analysis; scripts/service-worker.test.mjs pins the absence
// until that happens deliberately.
//
// skipWaiting + clients.claim are safe for the same reason they were judged
// safe in WP-1's design: this worker holds no versioned app assets, so there
// is no "old shell" a new worker could strand.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // A payload we cannot parse still deserves a notification — the generic
    // body below — rather than a silent drop.
  }

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

      // Tell every open tab regardless, so the in-app notifications list
      // refreshes — the dashboard's bell must not lag behind the lock screen.
      for (const client of windows) {
        client.postMessage({ type: 'trippy-push', notificationId: data.notificationId ?? null });
      }

      // App on screen: the in-app surface shows it, and an OS banner on top
      // of the open app would be a double notification.
      if (windows.some((client) => client.focused)) {
        return;
      }

      await self.registration.showNotification(data.title || 'trippy', {
        body: data.body || 'New activity in trippy',
        icon: '/trippy_logo_icon-256.png',
        data: { experienceId: data.experienceId ?? null },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const experienceId = event.notification.data && event.notification.data.experienceId;
  const url = experienceId ? `/experiences/${experienceId}` : '/';

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows[0];
      if (existing) {
        // postMessage + in-app routing rather than WindowClient.navigate():
        // navigate() requires a client this worker controls, and a worker with
        // no fetch handler may control nothing.
        await existing.focus();
        existing.postMessage({ type: 'trippy-push-navigate', url });
      } else {
        await self.clients.openWindow(url);
      }
    })(),
  );
});

// Best-effort only: browsers fire this rarely and inconsistently, so the
// robust path is PushService's boot reconciliation. When it does fire, the
// old subscription's own key lets us resubscribe without knowing which
// project's VAPID key this static file would otherwise need baked in.
self.addEventListener('pushsubscriptionchange', (event) => {
  const oldSubscription = event.oldSubscription;
  if (!oldSubscription || !oldSubscription.options || !oldSubscription.options.applicationServerKey) {
    return;
  }
  event.waitUntil(
    self.registration.pushManager
      .subscribe({
        userVisibleOnly: true,
        applicationServerKey: oldSubscription.options.applicationServerKey,
      })
      .then(() => {
        // The new endpoint reaches the registry on the next app open
        // (reconciliation); a fetch from here would need a session the
        // worker does not hold.
      })
      .catch(() => {}),
  );
});
