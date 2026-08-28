import { signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ItineraryTabComponent } from './itinerary-tab.component';
import { ItineraryStore } from './itinerary.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';
import { environment } from '../../../environments/environment';

/**
 * The calendar-subscription sheet: the token is a CREDENTIAL, and everything
 * asserted here follows from that.
 *
 * It is fetched only when the sheet opens (minting capability URLs for every
 * member who merely looks at the itinerary would scatter keys nobody asked
 * for), a failed mint says so rather than showing a dead sheet, rotation
 * replaces the URL in place, and the copy path is guarded — `writeText`
 * rejects in insecure contexts, and an unhandled rejection leaves a button
 * silently reading "Copy" (the Zelle lesson).
 */
describe('itinerary — the calendar feed sheet', () => {
  let fixture: ComponentFixture<ItineraryTabComponent>;
  let feedToken: jasmine.Spy;
  let rotateFeedToken: jasmine.Spy;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-700', role: 'member' as const };
  const TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1';
  const ROTATED = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2';

  const host = () => fixture.nativeElement as HTMLElement;
  const text = () => host().textContent ?? '';
  const urlInput = () => host().querySelector('input[aria-label="Calendar feed link"]') as HTMLInputElement | null;

  function button(label: string): HTMLButtonElement | undefined {
    return (Array.from(host().querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent!.trim().startsWith(label),
    );
  }

  async function openSheet(): Promise<void> {
    button('Sync your events')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [ItineraryTabComponent],
      providers: [
        {
          provide: ItineraryStore,
          useValue: itineraryStoreStub({
            itineraryDays: signal([{ date: '2026-08-10', items: [] }]),
            feedToken,
            rotateFeedToken,
          }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: ActivatedRoute, useValue: {} },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', members: [me], startDate: '2026-08-10', endDate: '2026-08-12' },
            isMe: (m: { id: string }) => m.id === 'me',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ItineraryTabComponent);
    fixture.detectChanges();
  }

  beforeEach(() => {
    feedToken = jasmine.createSpy('feedToken').and.resolveTo(TOKEN);
    rotateFeedToken = jasmine.createSpy('rotateFeedToken').and.resolveTo(ROTATED);
  });

  it('mints nothing until the sheet is opened', async () => {
    await setup();
    expect(feedToken).not.toHaveBeenCalled();

    await openSheet();
    expect(feedToken).toHaveBeenCalledTimes(1);
  });

  it('shows the feed URL against this project, and warns that the link IS the key', async () => {
    await setup();
    await openSheet();

    expect(urlInput()!.value).toBe(`${environment.supabaseUrl}/functions/v1/itinerary-feed?token=${TOKEN}`);
    expect(text()).toContain('Anyone with this link can see your events');
    // The scope promise, in the user's own words: the feed is what they
    // ATTEND, not the trip's whole itinerary.
    expect(text()).toContain("you're going to");
  });

  it('offers Google by cid and Apple by webcal, both derived from the one URL', async () => {
    await setup();
    await openSheet();

    const google = host().querySelector('a[href^="https://calendar.google.com/calendar/r?cid="]') as HTMLAnchorElement;
    expect(google).not.toBeNull();
    expect(decodeURIComponent(google.href)).toContain(`webcal:${environment.supabaseUrl.slice('https:'.length)}`);

    const webcal = host().querySelector('a[href^="webcal://"]') as HTMLAnchorElement;
    expect(webcal.getAttribute('href')).toBe(
      `${environment.supabaseUrl.replace('https:', 'webcal:')}/functions/v1/itinerary-feed?token=${TOKEN}`,
    );
  });

  it('does not re-mint on reopen — the URL a calendar already polls must not churn', async () => {
    await setup();
    await openSheet();
    host().querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    fixture.detectChanges();

    await openSheet();
    expect(feedToken).toHaveBeenCalledTimes(1);
  });

  it('says so when the mint fails, instead of a dead sheet', async () => {
    feedToken.and.rejectWith(new Error('network'));
    await setup();
    await openSheet();

    expect(host().querySelector('[role="alert"]')?.textContent).toContain("Couldn't get your calendar link");
    expect(urlInput()).toBeNull();
  });

  it('rotation swaps the URL in place', async () => {
    await setup();
    await openSheet();

    button('Reset the link')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(rotateFeedToken).toHaveBeenCalledTimes(1);
    expect(urlInput()!.value).toContain(ROTATED);
    expect(urlInput()!.value).not.toContain(TOKEN);
  });

  it('keeps the OLD url on a failed rotation, and says the old one still works', async () => {
    rotateFeedToken.and.rejectWith(new Error('network'));
    await setup();
    await openSheet();

    button('Reset the link')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(urlInput()!.value).toContain(TOKEN);
    expect(text()).toContain('The old one still works.');
  });

  it('reports a refused clipboard write instead of silently doing nothing', async () => {
    await setup();
    await openSheet();
    spyOn(navigator.clipboard, 'writeText').and.rejectWith(new Error('denied'));

    button('Copy link')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).toContain('copy it by hand');
  });
});
