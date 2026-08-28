import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { DemoService } from './demo.service';
import { NotificationsService } from './notifications.service';
import { SupabaseService } from './supabase.service';

/**
 * Web push (WP-A2 phase 1): the client half of the notification sender.
 *
 * The server half already exists for every signed-in user — the notification
 * triggers write rows whether or not this device can show them. What this
 * service owns is the DEVICE's participation: the service worker, the
 * browser's permission, the PushSubscription, and the registry row that lets
 * the push-sender find this device. Push is an enhancement everywhere in this
 * file: no failure here may break boot, sign-in, or sign-out.
 *
 * Permission is requested IN CONTEXT (the dashboard affordance), never at
 * boot — both politeness and acceptance rates. `initialize()` runs at boot
 * but only registers the worker and, when permission was ALREADY granted,
 * reconciles the subscription with the registry:
 *
 *   - `pushsubscriptionchange` is unreliable across browsers, so boot
 *     reconciliation is the robust path for a rotated subscription;
 *   - the sender prunes registry rows on 404/410, and reconciliation is what
 *     re-registers a live subscription after a prune;
 *   - registration goes through `register_push_token`, whose ON CONFLICT
 *     steals the endpoint from a previous account on this browser — the
 *     server-side guarantee that sign-out hygiene here is best-effort, not
 *     load-bearing.
 */
@Injectable({ providedIn: 'root' })
export class PushService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly notifications = inject(NotificationsService);
  private readonly router = inject(Router);

  /** Browser support, decided once — the affordance never renders without it. */
  readonly supported =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window;

  private readonly permission = signal<NotificationPermission>(
    this.supported ? Notification.permission : 'denied',
  );

  /**
   * True right after an in-session deny, so the affordance can explain the
   * browser-settings path ONCE instead of leaving a dead button (F-106).
   * Deliberately not persisted: a permanently-denied browser shows no push UI
   * at all on later visits — a recurring "you said no, here's how to change
   * your mind" card is nagging, not helpfulness.
   */
  readonly deniedJustNow = signal(false);

  private readonly demo = inject(DemoService);

  /**
   * The dashboard affordance renders exactly when asking is possible. Not in
   * demo: the browser's permission prompt would fire before the interceptor
   * could refuse the registration, and a demo visitor's device should not be
   * asked to subscribe to a fictional person's notifications.
   */
  readonly canOffer = computed(
    () => this.supported && this.permission() === 'default' && !!this.authService.userId() && !this.demo.isDemo(),
  );

  readonly enabled = computed(() => this.supported && this.permission() === 'granted');

  private registration: ServiceWorkerRegistration | null = null;

  /**
   * Boot path (provideAppInitializer): register the worker, wire the message
   * channel, reconcile if already granted. Every step swallowed — boot must
   * never fail over an enhancement (the storage-cap fail-open precedent).
   */
  async initialize(): Promise<void> {
    if (!this.supported) {
      return;
    }

    try {
      this.registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    } catch {
      return;
    }

    navigator.serviceWorker.addEventListener('message', (event) => this.onWorkerMessage(event));

    // A browser that granted permission for a REAL account earlier would
    // otherwise re-register its endpoint under the demo uid at boot.
    if (this.permission() === 'granted' && this.authService.userId() && !this.demo.isDemo()) {
      void this.reconcile();
    }
  }

  /**
   * The affordance's click. Requesting permission MUST stay inside the user
   * gesture (Safari enforces it), which is why this does not defer.
   */
  async enable(): Promise<void> {
    if (!this.supported) {
      return;
    }

    let outcome: NotificationPermission;
    try {
      outcome = await Notification.requestPermission();
    } catch {
      return;
    }
    this.permission.set(outcome);

    if (outcome === 'granted') {
      this.deniedJustNow.set(false);
      await this.reconcile();
    } else if (outcome === 'denied') {
      this.deniedJustNow.set(true);
    }
  }

  /**
   * Make the live subscription and the registry agree. Idempotent — the RPC
   * is an upsert — so calling it from boot, from enable() and after a prune
   * are all the same motion.
   */
  private async reconcile(): Promise<void> {
    const registration = this.registration;
    if (!registration) {
      return;
    }

    try {
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(environment.vapidPublicKey),
        });
      }

      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys) {
        return;
      }

      await this.supabase.client.rpc('register_push_token', {
        p_platform: 'web',
        p_token: json.endpoint,
        p_keys: { p256dh: json.keys['p256dh'], auth: json.keys['auth'] },
      });
    } catch {
      // A failed subscribe or a network blip leaves this device unregistered
      // until the next boot — never an error surface, push is optional.
    }
  }

  /**
   * Sign-out hygiene (best-effort): delete this device's registry row while
   * the session can still authorize it, and drop the browser subscription so
   * the next account starts clean. The load-bearing guarantee is the RPC's
   * steal-on-conflict, not this.
   */
  async unregisterForSignOut(): Promise<void> {
    if (!this.supported || !this.registration) {
      return;
    }

    try {
      const subscription = await this.registration.pushManager.getSubscription();
      if (!subscription) {
        return;
      }
      await this.supabase.client.from('device_push_tokens').delete().eq('token', subscription.endpoint);
      await subscription.unsubscribe();
    } catch {
      // Best-effort by design.
    }
  }

  private onWorkerMessage(event: MessageEvent): void {
    const data = event.data as { type?: string; url?: string } | null;
    if (!data || typeof data !== 'object') {
      return;
    }

    if (data.type === 'trippy-push') {
      // A push arrived while a tab was open: the worker suppressed the OS
      // banner when focused, so the in-app list is the surface that must not
      // lag (the F-113/F-285 staleness shape, pre-empted).
      void this.notifications.load();
    } else if (data.type === 'trippy-push-navigate' && typeof data.url === 'string' && data.url.startsWith('/')) {
      void this.router.navigateByUrl(data.url);
    }
  }
}

/** PushManager.subscribe wants the VAPID key as bytes, not base64url. */
function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  // An explicit ArrayBuffer, not the shorthand constructor: BufferSource's
  // typing rejects Uint8Array<ArrayBufferLike> under strict TS.
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}
