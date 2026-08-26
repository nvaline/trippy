import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { ActivityComponent } from './activity.component';
import { AppNotification, NotificationsService } from '../core/notifications.service';

/**
 * Activity — the screen the dashboard's notifications block became.
 *
 * `notifications-e2e.mjs` proves the rows and the policies; this proves the
 * screen renders them, distinguishes read from unread, says something when
 * there is nothing, and never claims "nothing happened" over a failed fetch
 * (F-219).
 *
 * Most of these assertions moved here wholesale from
 * `dashboard-notifications.spec.ts` — the behaviours did not change, the host
 * did. What is new is the empty state, the failure state, and tap-to-open,
 * none of which the inline block could have.
 */
describe('ActivityComponent', () => {
  let fixture: ComponentFixture<ActivityComponent>;
  let notifications: ReturnType<typeof signal<AppNotification[]>>;
  let loadFailed: ReturnType<typeof signal<boolean>>;
  let markRead: jasmine.Spy;
  let markAllRead: jasmine.Spy;
  let dismiss: jasmine.Spy;
  let load: jasmine.Spy;

  /** Its experience is gone — experience_id is `on delete set null`. */
  const orphaned: AppNotification = {
    id: 'n1',
    body: 'The experience "Tahoe Trip 2026" was deleted and is no longer available.',
    experienceId: null,
    actorId: null,
    readAt: null,
    createdAt: new Date('2026-08-05T10:00:00Z'),
  };
  const read: AppNotification = {
    id: 'n2',
    body: '"Sushi dinner" on Tue, Aug 11 was removed from Kyoto Autumn 2026.',
    experienceId: 'e1',
    actorId: 'u2',
    readAt: new Date('2026-08-05T11:00:00Z'),
    createdAt: new Date('2026-08-05T09:00:00Z'),
  };
  /** Unread AND still attached to its trip — the tappable case. */
  const openable: AppNotification = {
    id: 'n3',
    body: 'Ada assigned you charcoal on Kyoto Autumn 2026.',
    experienceId: 'e1',
    actorId: 'u2',
    readAt: null,
    createdAt: new Date('2026-08-05T12:00:00Z'),
  };

  async function setup(initial: AppNotification[], failed = false): Promise<void> {
    notifications = signal<AppNotification[]>(initial);
    loadFailed = signal(failed);
    markRead = jasmine.createSpy('markRead').and.resolveTo(undefined);
    markAllRead = jasmine.createSpy('markAllRead').and.resolveTo(undefined);
    dismiss = jasmine.createSpy('dismiss').and.resolveTo(true);
    load = jasmine.createSpy('load').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [ActivityComponent],
      providers: [
        provideRouter([]),
        {
          provide: NotificationsService,
          useValue: {
            refresh: () => undefined,
            notifications: notifications.asReadonly(),
            unreadCount: signal(initial.filter((n) => n.readAt === null).length),
            loadFailed: loadFailed.asReadonly(),
            load,
            markRead,
            markAllRead,
            dismiss,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ActivityComponent);
    fixture.detectChanges();
  }

  const text = () => fixture.nativeElement.textContent as string;
  const button = (label: string): HTMLButtonElement | undefined =>
    Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent?.trim() === label,
    ) as HTMLButtonElement | undefined;

  it('says something when there is nothing, rather than rendering blank', async () => {
    // The state the inline block never had: it simply did not render. A screen
    // you can navigate to has to account for being empty.
    await setup([]);
    expect(text()).toContain('Nothing new');
  });

  it('never claims "nothing new" over a failed fetch', async () => {
    // F-219: a failure that renders as emptiness tells the user something
    // false. The retry has to be reachable, too.
    await setup([], true);
    expect(text()).toContain("Couldn't load your activity");
    expect(text()).not.toContain('Nothing new');

    button('Try again')!.click();
    expect(load).toHaveBeenCalled();
  });

  it('renders the notification body verbatim', async () => {
    await setup([orphaned]);
    expect(text()).toContain('was deleted and is no longer available');
  });

  it('offers "Mark read" only on the unread one', async () => {
    await setup([orphaned, read]);
    const markButtons = Array.from(fixture.nativeElement.querySelectorAll('button')).filter(
      (b) => (b as HTMLButtonElement).textContent?.trim() === 'Mark read',
    );
    expect(markButtons.length).toBe(1);
  });

  it('marks one read through the service', async () => {
    await setup([orphaned]);
    button('Mark read')!.click();
    await fixture.whenStable();
    expect(markRead).toHaveBeenCalledWith('n1');
  });

  it('marks everything read from the header action', async () => {
    await setup([orphaned, read]);
    button('Mark all read')!.click();
    await fixture.whenStable();
    expect(markAllRead).toHaveBeenCalled();
  });

  it('hides "Mark all read" once nothing is unread', async () => {
    await setup([read]);
    expect(button('Mark all read')).toBeUndefined();
  });

  it('dismisses through the service', async () => {
    await setup([orphaned]);
    (fixture.nativeElement.querySelector('[aria-label^="Dismiss notification"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(dismiss).toHaveBeenCalledWith('n1');
  });

  it('says so when a dismiss fails rather than leaving it looking ignored', async () => {
    await setup([orphaned]);
    dismiss.and.resolveTo(false);

    (fixture.nativeElement.querySelector('[aria-label^="Dismiss notification"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).toContain("Couldn't dismiss that notification");
  });

  it('opens the trip a notification is about, and marks it read on the way', async () => {
    // The thing these rows could never do inline. Marking read is part of it:
    // going to look at the thing IS having read it, and asking for a second tap
    // afterwards is bookkeeping nobody does.
    await setup([openable]);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    const row = fixture.nativeElement.querySelector('button.text-left') as HTMLButtonElement;
    expect(row.textContent).toContain('Ada assigned you charcoal');
    row.click();
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith(['/experiences', 'e1']);
    expect(markRead).toHaveBeenCalledWith('n3');
  });

  it('does not offer a tap target when the trip is gone', async () => {
    // experience_id is nulled when the experience goes, so there is nowhere to
    // navigate. A control that does nothing tells the user they mis-tapped
    // (F-106) — the row is plain text instead.
    await setup([orphaned]);
    expect(fixture.nativeElement.querySelector('button.text-left')).toBeNull();
    expect(text()).toContain('was deleted and is no longer available');
  });

  it('does not re-mark an already-read notification when opening it', async () => {
    // The guard exists so opening old activity does not write for no reason.
    await setup([read]);
    (fixture.nativeElement.querySelector('button.text-left') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(markRead).not.toHaveBeenCalled();
  });
});
