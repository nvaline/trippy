import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { WritableSignal, signal } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService, MyExperienceInvite } from '../experiences/shell/member-invites.service';
import { NotificationsService } from '../core/notifications.service';
import { experienceServiceStub, friendsServiceStub, memberInvitesServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';

/**
 * The invitations carousel (design 6a): however many invites wait, the section
 * is one card tall, and position is told three ways — the "N of M" indicator,
 * the dots row, and the faded non-active cards. All three derive from one
 * clamped signal, and these specs pin that they move together and that a
 * handled invite leaving the list can never strand an out-of-range position.
 *
 * dashboard-invitations.spec.ts owns the Accept/Decline handler wiring; this
 * file owns the carousel chrome around it.
 */
describe('DashboardComponent — the invitations carousel', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let invites: WritableSignal<MyExperienceInvite[]>;
  let loadMyInvites: jasmine.Spy;

  function makeInvite(id: string, experienceName: string): MyExperienceInvite {
    return {
      inviteId: id,
      experienceId: `exp-${id}`,
      experienceName,
      invitedBy: 'dana-id',
      invitedByName: 'Dana',
      createdAt: new Date('2026-08-05T12:00:00Z'),
    };
  }

  async function setup(initial: MyExperienceInvite[]): Promise<void> {
    invites = signal<MyExperienceInvite[]>(initial);
    loadMyInvites = jasmine.createSpy('loadMyInvites').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        provideRouter([]),
        { provide: ExperienceService, useValue: experienceServiceStub() },
        { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
        { provide: FriendsService, useValue: friendsServiceStub() },
        {
          provide: MemberInvitesService,
          useValue: memberInvitesServiceStub({
            myInvites: invites.asReadonly(),
            loadMyInvites,
          }),
        },
        {
          provide: NotificationsService,
          useValue: {
            refresh: () => undefined,
            notifications: signal([]),
            unreadCount: signal(0),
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
    // A phone-width host so three 300px cards genuinely overflow and scrolling
    // is real. A narrow *element* is not a narrow viewport — but the carousel
    // has no media-query variants, so container width is the only thing under
    // test here; dashboard-header-fit.spec.ts is where a real viewport matters.
    fixture.nativeElement.style.display = 'block';
    fixture.nativeElement.style.width = '390px';
    fixture.detectChanges();
  }

  const text = () => fixture.nativeElement.textContent as string;

  function invitationsSection(): HTMLElement {
    const headings = Array.from(fixture.nativeElement.querySelectorAll('h2')) as HTMLElement[];
    const heading = headings.find((h) => (h.textContent ?? '').includes('Invitations'));
    return heading?.closest('section') as HTMLElement;
  }

  function scroller(): HTMLElement {
    return invitationsSection().querySelector('.snap-x') as HTMLElement;
  }

  function dots(): HTMLElement[] {
    const row = invitationsSection().querySelector('div[aria-hidden="true"]');
    return row ? (Array.from(row.children) as HTMLElement[]) : [];
  }

  function scrollToIndex(index: number): void {
    const el = scroller();
    const stride = (el.children[1] as HTMLElement).offsetLeft - (el.children[0] as HTMLElement).offsetLeft;
    el.scrollLeft = stride * index;
    el.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
  }

  const three = [makeInvite('i1', 'Tahoe Trip 2026'), makeInvite('i2', 'Desert Camp'), makeInvite('i3', "Sarah's Wedding")];

  it('shows the count beside the label and the position on the right', async () => {
    await setup(three);

    const heading = invitationsSection().querySelector('h2') as HTMLElement;
    expect(heading.textContent).toContain('Invitations');
    expect(heading.textContent).toContain('3');
    expect(text()).toContain('1 of 3');
  });

  it('draws one dot per invite, first active', async () => {
    await setup(three);

    const row = dots();
    expect(row.length).toBe(3);
    expect(row[0].classList).toContain('w-4');
    expect(row[0].classList).toContain('bg-indigo-600');
    expect(row[1].classList).toContain('w-1.5');
  });

  it('moves the indicator, the dots, and the card fade together on scroll', async () => {
    await setup(three);

    // Harness guard: without real overflow, scrollLeft stays 0 and everything
    // below passes vacuously.
    expect(scroller().scrollWidth)
      .withContext('the carousel does not overflow its container, so nothing can scroll')
      .toBeGreaterThan(scroller().clientWidth);

    expect((scroller().children[1] as HTMLElement).classList).toContain('opacity-70');

    scrollToIndex(1);

    expect(text()).toContain('2 of 3');
    expect(dots()[1].classList).toContain('w-4');
    expect(dots()[0].classList).toContain('w-1.5');
    expect((scroller().children[1] as HTMLElement).classList).not.toContain('opacity-70');
    expect((scroller().children[0] as HTMLElement).classList).toContain('opacity-70');
  });

  it('clamps the position when a handled invite leaves the list', async () => {
    await setup(three);
    scrollToIndex(2);
    expect(text()).toContain('3 of 3');

    invites.set(three.slice(0, 2));
    fixture.detectChanges();

    expect(text()).toContain('2 of 2');
    expect(dots().length).toBe(2);
    expect(dots()[1].classList).toContain('w-4');
  });

  it('renders no dots and no position for a single invitation', async () => {
    await setup([makeInvite('i1', 'Tahoe Trip 2026')]);

    expect(text()).not.toContain('1 of 1');
    expect(dots()).toEqual([]);
  });

  it('re-reads the invitations on arrival', async () => {
    await setup(three);

    // The service loads at construction and on user change only; without this
    // an invite sent mid-session waits for a full reload to appear.
    expect(loadMyInvites).toHaveBeenCalled();
  });
});
