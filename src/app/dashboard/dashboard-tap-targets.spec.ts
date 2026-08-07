import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService, MyExperienceInvite } from '../experiences/member-invites.service';
import { AppNotification, NotificationsService } from '../core/notifications.service';

/**
 * The 44 px floor, measured rather than reviewed (F-227).
 *
 * F-085 fixed tap targets as a *batch of sites* and every surface built after
 * it — reactions, notifications, friend invites, all 2026-08-05 — reintroduced
 * the class, because a convention that lives only in a closed finding reaches
 * only the code someone remembers. This spec is the enforcement that was
 * missing: it renders the real component with the real stylesheet (karma loads
 * `src/styles.css`, so Tailwind classes actually apply) and measures every
 * interactive control it can see.
 *
 * It covers the dashboard because that is the surface this harness can build.
 * The other F-227 sites — photo-detail reactions, the invite modal's friend
 * picker — need their own harnesses; when one exists, the `assertAllTargets`
 * shape below is what it should reuse.
 *
 * 44 px is the WCAG 2.5.5 / Apple HIG floor. If a design genuinely needs a
 * smaller control, exempt it here by name with a reason — do not lower the
 * constant.
 */
const MIN_TAP_TARGET_PX = 44;

/**
 * The app's shared primary button (`rounded-lg px-4 py-2`, 36 px tall) is used
 * at 36 sites. It clears WCAG 2.2 AA (2.5.8, 24 px) but not the 44 px floor
 * this lane measures against, and raising it is an app-wide density change —
 * a design decision, not a bug fix. Filed as **F-233** rather than swept in
 * here; delete this list when that row is settled either way.
 *
 * Everything else must meet the floor, which is the point: this exemption is
 * one named pattern with a finding attached, not a lowered bar.
 */
const PRIMARY_BUTTON_EXEMPTIONS = ['+ New Experience', 'Accept', 'Decline', 'Try again'];

describe('DashboardComponent — tap targets meet the 44 px floor', () => {
  let fixture: ComponentFixture<DashboardComponent>;

  const invite: MyExperienceInvite = {
    inviteId: 'invite-1',
    experienceId: 'exp-9',
    experienceName: "Sarah & Michael's Wedding Weekend",
    invitedByName: 'Dana',
    createdAt: new Date('2026-08-05T12:00:00Z'),
  };

  const unread: AppNotification = {
    id: 'n1',
    body: 'The experience "Tahoe Trip 2026" was deleted and is no longer available.',
    experienceId: null,
    readAt: null,
    createdAt: new Date('2026-08-05T10:00:00Z'),
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: {
            experiences: signal([]),
            loading: signal(false),
            loadFailed: signal(false),
            load: () => Promise.resolve(),
          },
        },
        { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
        { provide: FriendsService, useValue: { incomingRequests: signal([]) } },
        {
          provide: MemberInvitesService,
          useValue: {
            myInvites: signal([invite]),
            loadFailed: signal(false),
            loadMyInvites: () => Promise.resolve(),
            accept: () => Promise.resolve(''),
            decline: () => Promise.resolve(),
          },
        },
        {
          provide: NotificationsService,
          useValue: {
            notifications: signal([unread]),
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

    fixture = TestBed.createComponent(DashboardComponent);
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
    // Guards the spec itself: if a stub change empties the dashboard, every
    // assertion below passes vacuously and the floor stops being enforced.
    const names = measuredControls().map((c) => c.name);
    expect(names).toContain('Mark all read');
    expect(names).toContain('Mark read');
    expect(names.some((n) => n.startsWith('Dismiss notification'))).toBeTrue();
    expect(names).toContain('Accept');
  });

  it('gives the stylesheet to the test, so the measurements mean something', () => {
    // Tailwind classes only apply because karma loads src/styles.css. Without
    // it every box would measure ~0 and the spec would fail confusingly rather
    // than tell you why.
    const accept = measuredControls().find((c) => c.name === 'Accept');
    expect(accept!.height).toBeGreaterThan(0);
  });

  it('has no button below the floor in either dimension', () => {
    const tooSmall = measuredControls()
      .filter((c) => !PRIMARY_BUTTON_EXEMPTIONS.includes(c.name))
      .filter((c) => c.height < MIN_TAP_TARGET_PX || c.width < MIN_TAP_TARGET_PX);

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

  it('keeps the exemption list honest', () => {
    // An exemption that no longer matches anything is stale, and a stale
    // exemption is how a floor quietly stops applying. If F-233 gets fixed,
    // this fails and the list should be deleted rather than trimmed.
    const names = measuredControls().map((c) => c.name);
    const unused = PRIMARY_BUTTON_EXEMPTIONS.filter((e) => !names.includes(e));
    expect(unused)
      .withContext(`exemptions matching no rendered control: ${unused.join(', ')}`)
      .toEqual(['Try again']); // only rendered in the failed-load state, which this fixture isn't in
  });
});
