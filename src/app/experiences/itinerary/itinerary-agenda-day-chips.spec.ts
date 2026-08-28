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
 * The agenda's day chips: which day is selected by default, tapping between
 * them, and that the FAB always targets whichever day is currently selected.
 */
describe('ItineraryTabComponent — agenda day chips', () => {
  let fixture: ComponentFixture<ItineraryTabComponent>;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };

  const DAYS = [
    { date: '2026-08-10', items: [] },
    { date: '2026-08-11', items: [] },
    { date: '2026-08-12', items: [] },
  ];

  async function setup(range: { startDate: string; endDate: string }): Promise<void> {
    localStorage.removeItem('trippy-itinerary-view-v1:exp-1');

    await TestBed.configureTestingModule({
      imports: [ItineraryTabComponent],
      providers: [
        { provide: ItineraryStore, useValue: itineraryStoreStub({ itineraryDays: signal(DAYS) }) },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: ActivatedRoute, useValue: {} },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', members: [me], ...range },
            isMe: (m: { id: string }) => m.id === 'me',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ItineraryTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function chip(date: string): HTMLButtonElement {
    return fixture.nativeElement.querySelector(`[data-date="${date}"]`);
  }

  afterEach(() => jasmine.clock().uninstall());

  it('selects today by default when the trip is in progress', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-08-11T12:00:00'));

    await setup({ startDate: '2026-08-10', endDate: '2026-08-12' });

    expect(chip('2026-08-11').getAttribute('aria-pressed')).toBe('true');
    expect(chip('2026-08-10').getAttribute('aria-pressed')).toBe('false');
  });

  it('falls back to the first trip day when the trip has not started yet', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-01-01T12:00:00'));

    await setup({ startDate: '2026-08-10', endDate: '2026-08-12' });

    expect(chip('2026-08-10').getAttribute('aria-pressed')).toBe('true');
  });

  it('falls back to the first trip day once the trip is over', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-09-01T12:00:00'));

    await setup({ startDate: '2026-08-10', endDate: '2026-08-12' });

    expect(chip('2026-08-10').getAttribute('aria-pressed')).toBe('true');
  });

  it('selects the tapped day, and only that one', async () => {
    await setup({ startDate: '2026-08-10', endDate: '2026-08-12' });

    chip('2026-08-12').click();
    fixture.detectChanges();

    expect(chip('2026-08-12').getAttribute('aria-pressed')).toBe('true');
    expect(chip('2026-08-10').getAttribute('aria-pressed')).toBe('false');
    expect(chip('2026-08-11').getAttribute('aria-pressed')).toBe('false');
  });

  it('scrolls the selected chip into view on selection', async () => {
    const scrollSpy = spyOn(HTMLElement.prototype, 'scrollIntoView');

    await setup({ startDate: '2026-08-10', endDate: '2026-08-12' });
    await fixture.whenStable();

    chip('2026-08-12').click();
    fixture.detectChanges();
    await fixture.whenStable();

    const target = chip('2026-08-12');
    expect(scrollSpy.calls.all().some((call) => call.object === target)).toBe(true);
  });

  it('the FAB opens the add-event form for the currently selected day', async () => {
    await setup({ startDate: '2026-08-10', endDate: '2026-08-12' });

    chip('2026-08-12').click();
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('button[aria-label="Add event"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[appModal]').textContent).toContain(formatDayHeader('2026-08-12'));
  });
});
