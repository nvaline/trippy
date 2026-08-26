import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { NotificationsService } from './notifications.service';
import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub } from '../../testing/store-stubs';

/**
 * F-143's client half. `notifications-e2e.mjs` proves the database side — who
 * may read, mark read and dismiss, and that the triggers write the right rows.
 * This covers the behaviour that only exists here: the optimistic mark-read
 * and what happens when a write fails.
 */
describe('NotificationsService (F-143)', () => {
  const rows = [
    { id: 'n1', body: 'Trip deleted', experience_id: null, read_at: null, created_at: '2026-08-05T10:00:00Z' },
    { id: 'n2', body: 'Event removed', experience_id: 'e1', read_at: '2026-08-05T09:00:00Z', created_at: '2026-08-05T09:00:00Z' },
  ];

  let update: jasmine.Spy;
  let del: jasmine.Spy;
  let updateResult: { error: { message: string } | null };
  let deleteResult: { error: { message: string } | null };
  let service: NotificationsService;

  async function setup(initial = rows): Promise<NotificationsService> {
    updateResult = { error: null };
    deleteResult = { error: null };
    update = jasmine.createSpy('update').and.callFake(() => ({ eq: () => Promise.resolve(updateResult) }));
    del = jasmine.createSpy('delete').and.callFake(() => ({ eq: () => Promise.resolve(deleteResult) }));

    const from = () => ({
      select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: initial, error: null }) }) }),
      update,
      delete: del,
    });

    TestBed.configureTestingModule({
      providers: [
        NotificationsService,
        { provide: SupabaseService, useValue: { client: { from } } },
        { provide: AuthService, useValue: { userId: () => 'u1', profile: signal(null) } },
        { provide: BlocksService, useValue: blocksServiceStub() },
      ],
    });

    const created = TestBed.inject(NotificationsService);
    await created.load();
    return created;
  }

  it('loads newest-first and maps the row shape', async () => {
    service = await setup();
    expect(service.notifications().map((n) => n.id)).toEqual(['n1', 'n2']);
    expect(service.notifications()[0].readAt).toBeNull();
    expect(service.notifications()[1].readAt instanceof Date).toBeTrue();
    expect(service.notifications()[0].experienceId).toBeNull();
  });

  it('counts only the unread ones', async () => {
    service = await setup();
    expect(service.unreadCount()).toBe(1);
  });

  it('marks one read and updates only read_at', async () => {
    service = await setup();
    await service.markRead('n1');

    expect(service.unreadCount()).toBe(0);
    // Naming any other column would fail at the privilege layer (F-054), so
    // the payload is the assertion.
    expect(Object.keys(update.calls.mostRecent().args[0])).toEqual(['read_at']);
  });

  it('does not re-write one that is already read', async () => {
    service = await setup();
    await service.markRead('n2');
    expect(update).not.toHaveBeenCalled();
  });

  it('rolls the mark-read back when the write fails', async () => {
    // Optimistic locally, but a failure must not leave the row looking read
    // when the database still says otherwise.
    service = await setup();
    updateResult = { error: { message: 'network' } };

    await service.markRead('n1');

    expect(service.notifications()[0].readAt).toBeNull();
    expect(service.unreadCount()).toBe(1);
  });

  it('marks every unread one read in a single pass', async () => {
    service = await setup();
    await service.markAllRead();
    expect(service.unreadCount()).toBe(0);
    expect(update).toHaveBeenCalledTimes(1); // n2 was already read
  });

  it('removes a dismissed notification and reports success', async () => {
    service = await setup();
    const ok = await service.dismiss('n1');

    expect(ok).toBeTrue();
    expect(service.notifications().map((n) => n.id)).toEqual(['n2']);
  });

  it('keeps the notification on screen when the dismiss fails', async () => {
    // Hiding a row the database still holds would have it reappear on the
    // next load, which reads as the dismiss button being broken.
    service = await setup();
    deleteResult = { error: { message: 'denied' } };

    const ok = await service.dismiss('n1');

    expect(ok).toBeFalse();
    expect(service.notifications().map((n) => n.id)).toEqual(['n1', 'n2']);
  });
});
