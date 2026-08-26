import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { NotificationsService, AppNotification } from './notifications.service';
import { PushService } from './push.service';
import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub } from '../../testing/store-stubs';

/**
 * The client half of push delivery (WP-A2), tested at its seams.
 *
 * The real subscription machinery belongs to the browser and is exercised
 * live; what these specs own is the service's CONTRACT with the app: boot
 * never fails over push, the worker's messages reach the right services, the
 * sign-out hygiene actually deletes, and the in-app notifications list
 * applies the same blocked-author rule the sender applies server-side.
 */
describe('push delivery (WP-A2)', () => {
  describe('PushService', () => {
    let userId: string | null;

    /**
     * Per-build counters, one OBJECT per instance — deliberately not shared
     * `let`s. Each initialize() leaves a message listener on the global
     * `navigator.serviceWorker` for the life of the Karma page, so a
     * dispatched event reaches every instance ever built; with shared
     * counters the older instances' stubs would inflate the current spec's
     * numbers. Old instances write to their own old context instead.
     * (Production has exactly one instance, once, at boot.)
     */
    interface BuildContext {
      deletedTokens: string[];
      rpcCalls: { fn: string; args: unknown }[];
      loadCalls: number;
      navigations: string[];
      unsubscribed: boolean;
    }

    function build(): { service: PushService; ctx: BuildContext; registration: ServiceWorkerRegistration } {
      const ctx: BuildContext = { deletedTokens: [], rpcCalls: [], loadCalls: 0, navigations: [], unsubscribed: false };

      const subscription = {
        endpoint: 'https://push.example/sub-1',
        toJSON: () => ({ endpoint: 'https://push.example/sub-1', keys: { p256dh: 'pk', auth: 'ak' } }),
        options: {},
        unsubscribe: () => {
          ctx.unsubscribed = true;
          return Promise.resolve(true);
        },
      };

      const registration = {
        pushManager: {
          getSubscription: () => Promise.resolve(subscription),
          subscribe: () => Promise.resolve(subscription),
        },
      } as unknown as ServiceWorkerRegistration;

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          PushService,
          {
            provide: SupabaseService,
            useValue: {
              client: {
                rpc: (fn: string, args: unknown) => {
                  ctx.rpcCalls.push({ fn, args });
                  return Promise.resolve({ data: null, error: null });
                },
                from: () => ({
                  delete: () => ({
                    eq: (_column: string, value: string) => {
                      ctx.deletedTokens.push(value);
                      return Promise.resolve({ error: null });
                    },
                  }),
                }),
              },
            },
          },
          { provide: AuthService, useValue: { userId: () => userId } },
          {
            provide: NotificationsService,
            useValue: {
              load: () => {
                ctx.loadCalls++;
                return Promise.resolve();
              },
            },
          },
          {
            provide: Router,
            useValue: {
              navigateByUrl: (url: string) => {
                ctx.navigations.push(url);
                return Promise.resolve(true);
              },
            },
          },
        ],
      });
      return { service: TestBed.inject(PushService), ctx, registration };
    }

    it('swallows a failing worker registration — boot never fails over push', async () => {
      userId = 'me';
      const { service } = build();
      spyOn(navigator.serviceWorker, 'register').and.rejectWith(new Error('registration refused'));

      await expectAsync(service.initialize()).toBeResolved();
    });

    it("registers the worker with updateViaCache 'none' — the stale-SW trap", async () => {
      userId = 'me';
      const { service, registration } = build();
      const register = spyOn(navigator.serviceWorker, 'register').and.resolveTo(registration);

      await service.initialize();

      expect(register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });
    });

    it('does not offer the affordance while signed out', () => {
      userId = null;
      const { service } = build();
      expect(service.canOffer()).toBeFalse();
    });

    it('routes a worker push message into a notifications reload', async () => {
      userId = 'me';
      const { service, ctx, registration } = build();
      spyOn(navigator.serviceWorker, 'register').and.resolveTo(registration);
      await service.initialize();

      navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'trippy-push' } }));

      expect(ctx.loadCalls).toBe(1);
    });

    it('routes a worker navigate message into the router, same-origin paths only', async () => {
      userId = 'me';
      const { service, ctx, registration } = build();
      spyOn(navigator.serviceWorker, 'register').and.resolveTo(registration);
      await service.initialize();

      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', { data: { type: 'trippy-push-navigate', url: '/experiences/e1' } }),
      );
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', { data: { type: 'trippy-push-navigate', url: 'https://evil.example/' } }),
      );

      expect(ctx.navigations).toEqual(['/experiences/e1']);
    });

    it('sign-out hygiene deletes the registry row for this subscription and unsubscribes', async () => {
      userId = 'me';
      const { service, ctx, registration } = build();
      spyOn(navigator.serviceWorker, 'register').and.resolveTo(registration);
      await service.initialize();

      await service.unregisterForSignOut();

      expect(ctx.deletedTokens).toEqual(['https://push.example/sub-1']);
      expect(ctx.unsubscribed).toBeTrue();
    });
  });

  describe('NotificationsService blocked-author filter', () => {
    const row = (id: string, actorId: string | null) => ({
      id,
      body: `notification ${id}`,
      experience_id: null,
      actor_id: actorId,
      read_at: null,
      created_at: '2026-08-15T10:00:00Z',
    });

    async function buildWith(blocked: Set<string>): Promise<NotificationsService> {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          NotificationsService,
          {
            provide: SupabaseService,
            useValue: {
              client: {
                from: () => ({
                  select: () => ({
                    order: () => ({ limit: () => Promise.resolve({ data: [row('n1', 'friend'), row('n2', 'foe'), row('n3', null)], error: null }) }),
                  }),
                }),
              },
            },
          },
          { provide: AuthService, useValue: { userId: () => 'me', profile: signal(null) } },
          {
            provide: BlocksService,
            useValue: blocksServiceStub({ blockedIds: signal<ReadonlySet<string>>(blocked) }),
          },
        ],
      });
      const service = TestBed.inject(NotificationsService);
      await service.load();
      return service;
    }

    it('hides a blocked actor\'s notifications — the sender\'s rule, applied in-app', async () => {
      const service = await buildWith(new Set(['foe']));
      const ids = service.notifications().map((n: AppNotification) => n.id);
      expect(ids).toEqual(['n1', 'n3']);
    });

    it('a null actor always passes — system events and reports have no author to block', async () => {
      const service = await buildWith(new Set(['foe', 'friend']));
      const ids = service.notifications().map((n: AppNotification) => n.id);
      expect(ids).toEqual(['n3']);
    });

    it('unreadCount counts the filtered list, not the raw one', async () => {
      const service = await buildWith(new Set(['foe']));
      expect(service.unreadCount()).toBe(2);
    });
  });
});
