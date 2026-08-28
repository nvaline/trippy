import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ExperienceDetailComponent } from './experience-detail.component';
import { ExperienceContext } from './experience-context';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExperienceChatStore } from '../chat/experience-chat.store';
import { ShoppingStore } from '../shopping/shopping.store';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { IdeasStore } from '../ideas/ideas.store';
import { ExpensesStore } from '../expenses/expenses.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ExperienceService } from '../../dashboard/experience.service';
import { experienceChatStoreStub,
  experienceDetailStoreStub,
  experienceServiceStub,
  expensesStoreStub,
  itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';
import { LocationSearchService } from '../../shared/location-search.service';

/**
 * The compact banner (design 1d) — the invariants that outlived the collapsing
 * hero it replaced.
 *
 * experience-header-collapse.spec.ts died with the collapse machinery, but
 * what it protected was never the collapse: it was that the way OUT (back),
 * the way IN for others (Invite), and the trip's identity survive whatever the
 * header does (F-093's lineage). A fixed banner makes those properties
 * structural, and this file keeps them stated.
 *
 * The stack-opens-the-sheet assertion exists because the stub's `openMembers`
 * default is a silent no-op — wire the banner's stack to nothing and every
 * other suite stays green while the roster becomes unreachable.
 */
describe('experience banner (design 1d)', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;
  let openInviteModal: jasmine.Spy;
  let openMembers: jasmine.Spy;

  function member(id: string) {
    return { id, displayName: `User ${id}`, initials: 'UU', color: 'bg-indigo-700', role: 'member' as const };
  }

  const baseExperience = {
    id: 'exp-1',
    name: 'Tahoe Trip 2026',
    location: 'Lake Tahoe, CA',
    dateRange: 'Aug 10 – 14',
    startDate: '2026-08-10',
    endDate: '2026-08-14',
    createdBy: 'me',
    members: [member('m1'), member('m2'), member('m3'), member('m4'), member('m5')],
  };

  async function render(overrides: Partial<typeof baseExperience> = {}, isCreator = true): Promise<void> {
    const experience = { ...baseExperience, ...overrides };
    openInviteModal = jasmine.createSpy('openInviteModal').and.resolveTo(undefined);
    openMembers = jasmine.createSpy('openMembers');

    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          { provide: ExperienceContext, useValue: { experience, days: () => [] } },
          {
            provide: ExperienceDetailStore,
            useValue: experienceDetailStoreStub({ isCreator: signal(isCreator), openInviteModal, openMembers }),
          },
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: ExpensesStore, useValue: expensesStoreStub() },
          { provide: IdeasStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TimelinePhotoStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ExperienceChatStore, useValue: experienceChatStoreStub() },
          { provide: ShoppingStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        ],
      },
    });

    await TestBed.configureTestingModule({
      imports: [ExperienceDetailComponent],
      providers: [
        provideRouter([]),
        { provide: ExperienceService, useValue: experienceServiceStub() },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map() as never } } },
        { provide: LocationSearchService, useValue: { search: () => Promise.resolve([]) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExperienceDetailComponent);
    fixture.detectChanges();
  }

  const backLink = () => fixture.nativeElement.querySelector('a[aria-label="Back to dashboard"]') as HTMLElement;
  /** The banner div — the back button is its direct child. */
  const banner = () => backLink().parentElement as HTMLElement;

  it('keeps the way out visible and unclipped inside the banner', async () => {
    await render();

    // Stylesheet guard: karma loads styles.css, so the fixed height is real —
    // without it every rect below measures 0 and asserts nothing.
    const bannerRect = banner().getBoundingClientRect();
    expect(bannerRect.height).withContext('the banner renders at its fixed height').toBe(120);

    const back = backLink().getBoundingClientRect();
    expect(backLink().getAttribute('href')).toBe('/dashboard');
    expect(back.top).toBeGreaterThanOrEqual(bannerRect.top);
    expect(back.bottom).toBeLessThanOrEqual(bannerRect.bottom);
    expect(back.width).toBeGreaterThanOrEqual(32);
  });

  it('opens the invite modal from the banner pill', async () => {
    await render();

    const invite = (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find(
      (b) => b.textContent?.trim() === 'Invite',
    )!;
    invite.click();

    expect(openInviteModal).toHaveBeenCalled();
  });

  it('shows the edit pencil to the creator and to nobody else', async () => {
    await render({}, true);
    expect(fixture.nativeElement.querySelector('[aria-label="Edit experience"]')).not.toBeNull();

    fixture.destroy();
    TestBed.resetTestingModule();

    await render({}, false);
    expect(fixture.nativeElement.querySelector('[aria-label="Edit experience"]')).toBeNull();
  });

  it('names the trip, with the location and dates beneath', async () => {
    await render();

    const h1 = fixture.nativeElement.querySelector('h1') as HTMLElement;
    expect(h1.textContent?.trim()).toBe('Tahoe Trip 2026');
    expect(fixture.nativeElement.textContent).toContain('Lake Tahoe, CA');
    expect(fixture.nativeElement.textContent).toContain('Aug 10 – 14');
  });

  it('never renders a leading separator when the trip has no location', async () => {
    await render({ location: '' });

    const subtitle = banner().querySelector('p') as HTMLElement;
    expect(subtitle.textContent?.replace(/\s+/g, ' ').trim()).toBe('Aug 10 – 14');
  });

  it('keeps a long name clear of the back button', async () => {
    await render({ name: "Sarah & Michael's Wedding Weekend in Lake Tahoe" });

    const h1 = fixture.nativeElement.querySelector('h1') as HTMLElement;
    const back = backLink().getBoundingClientRect();
    const title = h1.getBoundingClientRect();

    // truncate pins the name to one line at the banner's foot; the back
    // button owns the top-left. They must never intersect, whatever the name.
    const intersects = title.top < back.bottom && back.top < title.bottom && title.left < back.right;
    expect(intersects).withContext('the title climbed behind the back button').toBeFalse();
  });

  it('stacks three avatars with a +N chip carrying the rest', async () => {
    await render();

    const stack = fixture.nativeElement.querySelector('button[aria-label="View members (5)"]') as HTMLElement;
    expect(stack).not.toBeNull();
    expect(stack.textContent).toContain('+2');
    // Three initials spans plus the chip.
    expect(stack.querySelectorAll('span').length).toBe(4);
  });

  it('opens the members sheet from the stack — the roster must stay reachable', async () => {
    await render();

    (fixture.nativeElement.querySelector('button[aria-label="View members (5)"]') as HTMLButtonElement).click();

    expect(openMembers).toHaveBeenCalled();
  });
});
