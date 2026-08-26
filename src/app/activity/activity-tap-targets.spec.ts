import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { ActivityComponent } from './activity.component';
import { AppNotification, NotificationsService } from '../core/notifications.service';

/**
 * The 44 px floor on Activity, measured rather than reviewed (F-227).
 *
 * These controls used to be on the dashboard, and its tap-target spec measured
 * them there. They moved, so the enforcement moved with them — deleting those
 * assertions and leaving it at that would have retired the floor for the
 * destructive control it was written about.
 *
 * `dashboard-tap-targets.spec.ts` says of itself that when another harness
 * exists, its shape is what that harness should reuse. This is that harness,
 * and it reuses it deliberately.
 */
const MIN_TAP_TARGET_PX = 44;

describe('ActivityComponent — tap targets meet the 44 px floor', () => {
  let fixture: ComponentFixture<ActivityComponent>;

  const unread: AppNotification = {
    id: 'n1',
    body: 'Ada assigned you charcoal on Kyoto Autumn 2026.',
    experienceId: 'e1',
    actorId: 'u2',
    readAt: null,
    createdAt: new Date('2026-08-05T10:00:00Z'),
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ActivityComponent],
      providers: [
        provideRouter([]),
        {
          provide: NotificationsService,
          useValue: {
            refresh: () => undefined,
            notifications: signal([unread]).asReadonly(),
            unreadCount: signal(1),
            loadFailed: signal(false),
            load: () => Promise.resolve(),
            markRead: () => Promise.resolve(),
            markAllRead: () => Promise.resolve(),
            dismiss: () => Promise.resolve(true),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ActivityComponent);
    fixture.detectChanges();
  });

  /** Every rendered button, with its measured box and a name worth reading in a failure. */
  function measuredControls(): { name: string; width: number; height: number }[] {
    return Array.from(fixture.nativeElement.querySelectorAll('button')).map((el) => {
      const button = el as HTMLButtonElement;
      const rect = button.getBoundingClientRect();
      const name = (button.getAttribute('aria-label') ?? button.textContent ?? '').trim().slice(0, 60);
      return { name: name || '(unnamed)', width: rect.width, height: rect.height };
    });
  }

  it('renders the controls this spec exists to measure', () => {
    // Guards the spec itself: a stub change that empties the screen would make
    // every assertion below pass vacuously and retire the floor silently.
    const names = measuredControls().map((c) => c.name);
    expect(names).toContain('Mark all read');
    expect(names).toContain('Mark read');
    expect(names.some((n) => n.startsWith('Dismiss notification'))).toBeTrue();
  });

  it('gives the stylesheet to the test, so the measurements mean something', () => {
    // Tailwind applies only because karma loads src/styles.css; without it
    // every box measures ~0 and the floor would pass for the wrong reason.
    const markRead = measuredControls().find((c) => c.name === 'Mark read');
    expect(markRead!.height).toBeGreaterThan(0);
  });

  it('has no button below the floor in either dimension', () => {
    const tooSmall = measuredControls().filter(
      (c) => c.height < MIN_TAP_TARGET_PX || c.width < MIN_TAP_TARGET_PX,
    );

    expect(tooSmall)
      .withContext(
        `controls under ${MIN_TAP_TARGET_PX}px: ` +
          tooSmall.map((c) => `"${c.name}" ${c.width.toFixed(1)}×${c.height.toFixed(1)}`).join(', '),
      )
      .toEqual([]);
  });

  it('keeps the destructive dismiss at least as large as its neighbour', () => {
    // The specific mis-tap F-227 called out: dismiss *destroys* the
    // notification and sits one gap away from the harmless "Mark read".
    const controls = measuredControls();
    const dismiss = controls.find((c) => c.name.startsWith('Dismiss notification'))!;
    const markRead = controls.find((c) => c.name === 'Mark read')!;

    expect(dismiss.width).toBeGreaterThanOrEqual(MIN_TAP_TARGET_PX);
    expect(dismiss.height).toBeGreaterThanOrEqual(markRead.height);
  });
});
