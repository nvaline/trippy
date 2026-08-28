import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { Router, provideRouter } from '@angular/router';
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

@Component({ template: '' })
class BlankTabComponent {}

/**
 * The experience's bottom tab bar and its More sheet (design 1d) — the shared
 * navigation that replaced the pill strip.
 *
 * tab-scrub.spec.ts died with the scrubbing, but the invariant it uniquely
 * held survives here: a plain tap navigates through the anchor's routerLink,
 * against a real router with real child routes. This file also owns the 44px
 * floor for this screen — dashboard-tap-targets measures only <button>s and
 * only on the dashboard, so nav <a> items here are otherwise unmeasured.
 */
describe('experience bottom bar (design 1d)', () => {
  let harness: RouterTestingHarness;
  let balanceCents: ReturnType<typeof signal<number>>;

  const experience = {
    id: 'exp-1',
    name: 'Tahoe Trip 2026',
    location: 'Lake Tahoe, CA',
    dateRange: 'Aug 10 – 14',
    startDate: '2026-08-10',
    endDate: '2026-08-14',
    createdBy: 'me',
    members: [{ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-700', role: 'member' as const }],
  };

  async function setup(startUrl = '/experiences/exp-1/timeline', cents = 0): Promise<void> {
    balanceCents = signal(cents);

    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          { provide: ExperienceContext, useValue: { experience, days: () => [] } },
          { provide: ExperienceDetailStore, useValue: experienceDetailStoreStub() },
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: ExpensesStore, useValue: expensesStoreStub({ myBalanceCents: balanceCents }) },
          { provide: IdeasStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TimelinePhotoStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ExperienceChatStore, useValue: experienceChatStoreStub() },
          { provide: ShoppingStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        ],
      },
    });

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'experiences/:id',
            component: ExperienceDetailComponent,
            children: [
              { path: '', redirectTo: 'timeline', pathMatch: 'full' },
              { path: 'chat', component: BlankTabComponent },
              { path: 'timeline', component: BlankTabComponent },
              { path: 'itinerary', component: BlankTabComponent },
              { path: 'ideas', component: BlankTabComponent },
              { path: 'expenses', component: BlankTabComponent },
              { path: 'shopping', component: BlankTabComponent },
            ],
          },
        ]),
        { provide: ExperienceService, useValue: experienceServiceStub() },
        { provide: LocationSearchService, useValue: { search: () => Promise.resolve([]) } },
      ],
    }).compileComponents();

    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(startUrl);
    harness.detectChanges();
  }

  const root = () => harness.routeNativeElement!.ownerDocument.body as HTMLElement;
  const nav = () => root().querySelector('nav[aria-label="Primary"]') as HTMLElement;
  const items = () => Array.from(nav().querySelectorAll('a, button')) as HTMLElement[];
  const itemByLabel = (label: string) => items().find((el) => el.textContent?.includes(label))!;
  const underlineOf = (el: HTMLElement) => el.querySelector('span[aria-hidden="true"]');
  const url = () => TestBed.inject(Router).url;

  async function click(el: HTMLElement): Promise<void> {
    el.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  it('offers five destinations: four tabs and More', async () => {
    await setup();

    const anchors = Array.from(nav().querySelectorAll('a')) as HTMLAnchorElement[];
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual([
      '/experiences/exp-1/chat',
      '/experiences/exp-1/timeline',
      '/experiences/exp-1/itinerary',
      '/experiences/exp-1/expenses',
    ]);
    expect(itemByLabel('More').tagName).toBe('BUTTON');
    expect(nav().classList).toContain('pb-[env(safe-area-inset-bottom)]');
  });

  it('navigates on a plain tap — the invariant the old strip held', async () => {
    await setup();

    await click(itemByLabel('Chat'));
    expect(url()).toBe('/experiences/exp-1/chat');

    await click(itemByLabel('Expenses'));
    expect(url()).toBe('/experiences/exp-1/expenses');
  });

  it('marks only the current tab active, with the accent underline', async () => {
    await setup('/experiences/exp-1/timeline');

    expect(underlineOf(itemByLabel('Timeline'))).not.toBeNull();
    expect(itemByLabel('Timeline').className).toContain('text-indigo-600');
    expect(underlineOf(itemByLabel('Chat'))).toBeNull();
    expect(underlineOf(itemByLabel('More'))).toBeNull();
  });

  it('lights More for the tabs that live behind it', async () => {
    await setup('/experiences/exp-1/ideas');
    expect(underlineOf(itemByLabel('More'))).not.toBeNull();
    expect(underlineOf(itemByLabel('Timeline'))).toBeNull();

    await click(itemByLabel('Timeline'));
    expect(underlineOf(itemByLabel('More'))).toBeNull();

    // Both hidden tabs, deliberately: dropping either from moreActive() would
    // otherwise pass.
    await TestBed.inject(Router).navigateByUrl('/experiences/exp-1/shopping');
    harness.detectChanges();
    expect(underlineOf(itemByLabel('More'))).not.toBeNull();
  });

  it('shows the signed balance dot: emerald owed-to-you, rose you-owe, absent at zero', async () => {
    await setup('/experiences/exp-1/timeline', 2500);

    const dot = () => nav().querySelector('.bg-emerald-500, .bg-rose-500') as HTMLElement | null;
    expect(dot()!.classList).toContain('bg-emerald-500');
    expect(dot()!.getAttribute('aria-label')).toBe('Money owed to you');

    balanceCents.set(-2500);
    harness.detectChanges();
    expect(dot()!.classList).toContain('bg-rose-500');
    expect(dot()!.getAttribute('aria-label')).toBe('You owe money');

    balanceCents.set(0);
    harness.detectChanges();
    expect(dot()).toBeNull();
  });

  it('hides the balance dot while the Expenses tab itself is active (design 1f)', async () => {
    // The dot points at the screen that explains it; on that screen it is
    // redundant, and the mock says it clears contextually rather than on view.
    await setup('/experiences/exp-1/expenses', 2500);

    const dot = () => nav().querySelector('.bg-emerald-500, .bg-rose-500') as HTMLElement | null;
    expect(dot()).toBeNull();

    // Leaving the tab brings it straight back — the balance is still outstanding.
    await click(itemByLabel('Timeline'));
    expect(dot()).not.toBeNull();
  });

  it('keeps every destination on the 44px floor', async () => {
    await setup();

    for (const item of items()) {
      expect(item.getBoundingClientRect().height)
        .withContext(`"${item.textContent?.trim()}" is below the 44px tap floor`)
        .toBeGreaterThanOrEqual(44);
    }
  });

  it('opens the More sheet, and its entries navigate and close it', async () => {
    await setup();

    await click(itemByLabel('More'));
    const ideasLink = root().querySelector('[appModal] a[href="/experiences/exp-1/ideas"], div[role="dialog"] a') as HTMLElement;
    expect(ideasLink).withContext('the sheet lists Ideas').not.toBeNull();
    expect(root().textContent).toContain('Shopping');

    await click(ideasLink);
    expect(url()).toBe('/experiences/exp-1/ideas');
    expect(root().querySelector('div[role="dialog"]')).withContext('navigating closes the sheet').toBeNull();
  });

  it('closes the More sheet from the backdrop and from Escape', async () => {
    await setup();

    await click(itemByLabel('More'));
    (root().querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    harness.detectChanges();
    expect(root().querySelector('div[role="dialog"]')).toBeNull();

    await click(itemByLabel('More'));
    const panel = root().querySelector('div[role="dialog"]') as HTMLElement;
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    harness.detectChanges();
    expect(root().querySelector('div[role="dialog"]')).toBeNull();
  });

  it('redirects the bare experience URL to the timeline', async () => {
    // push-delivery navigates to /experiences/:id with no tab and relies on
    // this redirect existing; nothing else asserts it.
    await setup('/experiences/exp-1');

    expect(url()).toBe('/experiences/exp-1/timeline');
    expect(underlineOf(itemByLabel('Timeline'))).not.toBeNull();
  });
});
