import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { signal } from '@angular/core';
import { ItineraryTabComponent } from './itinerary-tab.component';
import { ItineraryStore } from './itinerary.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ExperienceMember, formatDayHeader } from '../../dashboard/experience';
import { itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * The calendar view's 3-day paging: all trip days render (cheap; itinerary
 * lists are small), so paging is real horizontal scroll plus an index
 * computation rather than a reslice — these specs drive that scroll for
 * real, the same way dashboard-invite-carousel.spec.ts does for its
 * carousel, because this repo runs Karma against real ChromeHeadless.
 */
describe('ItineraryTabComponent — calendar paging', () => {
  let fixture: ComponentFixture<ItineraryTabComponent>;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };

  // Spans a month boundary so the range-label assertion below exercises it.
  const DAYS = ['2026-08-29', '2026-08-30', '2026-08-31', '2026-09-01', '2026-09-02', '2026-09-03'].map((date) => ({
    date,
    items: [],
  }));

  async function setup(days = signal(DAYS)): Promise<void> {
    localStorage.setItem('trippy-itinerary-view-v1:exp-1', 'calendar');

    await TestBed.configureTestingModule({
      imports: [ItineraryTabComponent],
      providers: [
        { provide: ItineraryStore, useValue: itineraryStoreStub({ itineraryDays: days }) },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: ActivatedRoute, useValue: {} },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', members: [me], startDate: '2026-08-29', endDate: '2026-09-03' },
            isMe: (m: { id: string }) => m.id === 'me',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ItineraryTabComponent);
    // A phone-width host so three fixed-fraction day columns genuinely
    // overflow six days and scrolling is real — same reasoning as the
    // dashboard carousel spec.
    fixture.nativeElement.style.display = 'block';
    fixture.nativeElement.style.width = '390px';
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => localStorage.removeItem('trippy-itinerary-view-v1:exp-1'));

  function scroller(): HTMLElement {
    return fixture.nativeElement.querySelector('[data-calendar-scroller]');
  }

  function columnWidth(): number {
    return (fixture.nativeElement.querySelector('[data-day-column]') as HTMLElement).offsetWidth;
  }

  function scrollTo(dayIndex: number): void {
    const el = scroller();
    el.scrollLeft = dayIndex * columnWidth();
    el.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
  }

  function rangeLabel(): string {
    return (fixture.nativeElement.querySelector('[data-calendar-range]') as HTMLElement).textContent!.trim();
  }

  function chevron(label: string): HTMLButtonElement {
    return fixture.nativeElement.querySelector(`button[aria-label="${label}"]`);
  }

  it('starts on the trip\'s first three days when today falls outside the trip range', async () => {
    // No jasmine clock mock here — the real wall clock is not 2026-08-29
    // through 09-03 in any environment this runs in, which is exactly the
    // "trip not in progress" branch this asserts.
    await setup();

    expect(rangeLabel()).toBe('Aug 29 – 31');
    expect(chevron('Previous days').disabled).toBe(true);
    expect(chevron('Next days').disabled).toBe(false);
  });

  it('tracks the leading visible day from real scroll position, across a month boundary', async () => {
    await setup();

    scrollTo(3);

    expect(rangeLabel()).toBe('Sep 1 – 3');
    expect(chevron('Next days').disabled).toBe(true);
    expect(chevron('Previous days').disabled).toBe(false);
  });

  it('the next chevron pages forward by a full 3-day window', async () => {
    await setup();
    // `scrollBy` is overloaded (options object vs. x/y numbers), and jasmine's
    // typings pick the x/y arity for the spy — cast to keep the readable
    // options-object assertion below.
    const scrollBySpy = spyOn(scroller(), 'scrollBy') as jasmine.Spy;

    chevron('Next days').click();

    expect(scrollBySpy).toHaveBeenCalledWith({ left: 3 * columnWidth(), behavior: 'smooth' });
  });

  it('the FAB opens the add-event form for the leading visible calendar day', async () => {
    await setup();

    scrollTo(3);

    (fixture.nativeElement.querySelector('button[aria-label="Add event"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[appModal]').textContent).toContain(formatDayHeader('2026-09-01'));
  });

  it('does not re-snap to the trip start after a background refresh once the user has paged', async () => {
    // The one-shot guard's whole reason to exist: itineraryDays() re-emitting
    // (F-113's background re-read) must not be mistaken for "position again".
    // A naive effect reading itineraryDays() directly would silently reset
    // calendarWindowStart here, discarding a page the user just made.
    const days = signal(DAYS);
    await setup(days);

    scrollTo(3);
    expect(rangeLabel()).toBe('Sep 1 – 3');

    days.set(DAYS.map((d) => ({ ...d })));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(rangeLabel()).toBe('Sep 1 – 3');
  });
});
