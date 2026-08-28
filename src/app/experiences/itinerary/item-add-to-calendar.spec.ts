import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ExperienceDetailComponent } from '../shell/experience-detail.component';
import { ExperienceContext } from '../shell/experience-context';
import { ExperienceDetailStore } from '../shell/experience-detail.store';
import { ExperienceChatStore } from '../chat/experience-chat.store';
import { ShoppingStore } from '../shopping/shopping.store';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from './itinerary.store';
import { IdeasStore } from '../ideas/ideas.store';
import { ExpensesStore } from '../expenses/expenses.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ExperienceService } from '../../dashboard/experience.service';
import { ItineraryItem } from '../../dashboard/experience';
import { experienceChatStoreStub,
  experienceDetailStoreStub,
  experienceServiceStub,
  expensesStoreStub,
  itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * The item modal's "Add to calendar" row (one-off export).
 *
 * The format rules live in itinerary-ics.spec.ts; this file pins the WIRING —
 * that the anchor really carries the Google URL for the item on screen, that
 * the .ics download is built from that same item, and that both disappear
 * while the edit form is open. A wrong href here ships a link that opens
 * Google Calendar prefilled with someone else's event, and no format spec
 * would notice.
 */
describe('itinerary item modal — add to calendar', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-700', role: 'member' as const };
  let editingItemId: ReturnType<typeof signal<string | null>>;

  const item: ItineraryItem = {
    id: 'item-1',
    title: 'Ramen at Ichiran',
    date: '2026-08-10',
    startTime: '19:00',
    endTime: '20:00',
    ownerId: 'me',
    private: false,
    attendees: [],
    sourceIdeaId: null,
  };

  const host = () => fixture.nativeElement as HTMLElement;
  const googleLink = () =>
    host().querySelector('a[href^="https://calendar.google.com/"]') as HTMLAnchorElement | null;
  const icsButton = () =>
    (Array.from(host().querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent!.includes('.ics'),
    );

  beforeEach(async () => {
    editingItemId = signal<string | null>(null);

    const itineraryStub = itineraryStoreStub({
      itinerary: signal([item]),
      selectedItem: signal(item),
      editingItemId,
      attendingMembers: () => [me],
      inviteCandidates: () => [],
      startEditingSelectedItem: () => editingItemId.set(item.id),
    });

    const noopStore = { refresh: jasmine.createSpy('refresh') };

    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          {
            provide: ExperienceContext,
            useValue: {
              experience: { id: 'exp-1', name: 'Kyoto Autumn 2026', location: 'Kyoto, Japan', members: [me] },
              days: () => ['2026-08-10'],
              isMe: (m: { id: string }) => m.id === 'me',
            },
          },
          { provide: ExperienceDetailStore, useValue: experienceDetailStoreStub() },
          { provide: ItineraryStore, useValue: itineraryStub },
          { provide: ExpensesStore, useValue: expensesStoreStub() },
          { provide: IdeasStore, useValue: noopStore },
          { provide: TimelinePhotoStore, useValue: noopStore },
          { provide: ExperienceChatStore, useValue: experienceChatStoreStub() },
          { provide: ShoppingStore, useValue: noopStore },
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
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExperienceDetailComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('links Google Calendar to THIS event, prefilled and floating', () => {
    const link = googleLink()!;
    expect(link).withContext('the Google action is a real anchor').not.toBeNull();

    const url = new URL(link.href);
    expect(url.searchParams.get('text')).toBe('Ramen at Ichiran');
    expect(url.searchParams.get('dates')).toBe('20260810T190000/20260810T200000');
    expect(url.searchParams.get('location')).toBe('Kyoto, Japan');
    // A new tab, without handing the opener over.
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
  });

  it('downloads a one-event .ics named after the item, and revokes the blob URL', () => {
    const created: Blob[] = [];
    spyOn(URL, 'createObjectURL').and.callFake((blob: Blob) => {
      created.push(blob);
      return 'blob:fake';
    });
    const revoke = spyOn(URL, 'revokeObjectURL');
    const click = spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (this: HTMLAnchorElement) {
      // The anchor is synthetic — letting the click through would navigate the
      // test runner at a fake blob: URL.
      expect(this.download).toBe('Ramen at Ichiran.ics');
    });

    icsButton()!.click();

    expect(click).toHaveBeenCalledTimes(1);
    expect(created.length).toBe(1);
    expect(created[0].type).toBe('text/calendar');
    expect(revoke).toHaveBeenCalledWith('blob:fake');
  });

  it('serialises the event it downloaded, not a stale or foreign one', async () => {
    let captured: Blob | null = null;
    spyOn(URL, 'createObjectURL').and.callFake((blob: Blob) => {
      captured = blob;
      return 'blob:fake';
    });
    spyOn(URL, 'revokeObjectURL');
    spyOn(HTMLAnchorElement.prototype, 'click');

    icsButton()!.click();

    const ics = await (captured! as Blob).text();
    expect(ics).toContain('SUMMARY:Ramen at Ichiran');
    expect(ics).toContain('DTSTART:20260810T190000');
    expect(ics).toContain('UID:item-1@itrippy.net');
    expect(ics).toContain('LOCATION:Kyoto\\, Japan');
  });

  it('withdraws both actions while the edit form is open', () => {
    expect(googleLink()).not.toBeNull();

    editingItemId.set(item.id);
    fixture.detectChanges();

    // Two extra actions under a form invite a mis-tap that navigates away
    // mid-edit.
    expect(googleLink()).toBeNull();
    expect(icsButton()).toBeUndefined();
  });
});
