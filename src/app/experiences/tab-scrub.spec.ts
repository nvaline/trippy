import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ExperienceDetailComponent } from './experience-detail.component';
import { ExperienceContext } from './experience-context';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExperienceChatStore } from './experience-chat.store';
import { ShoppingStore } from './shopping.store';
import { ItineraryStore } from './itinerary.store';
import { IdeasStore } from './ideas.store';
import { ExpensesStore } from './expenses.store';
import { TimelinePhotoStore } from './timeline-photo.store';
import { ExperienceService } from '../dashboard/experience.service';
import { experienceDetailStoreStub, experienceServiceStub, expensesStoreStub, itineraryStoreStub } from '../../testing/store-stubs';
import { createViewport, Viewport } from '../../testing/viewport';

/**
 * Slide-to-select on the tab bar.
 *
 * A finger can scrub along the pill bar the way an iOS segmented control does:
 * the highlight previews under the finger, and the navigation commits **once,
 * on release** — each tab is a lazy route whose stores refresh on entry, so
 * navigating live at every crossing would load several pages in one gesture.
 *
 * While the scrub is live, every label hides below `sm`. That was the design
 * instinct and it has a mechanical reason this file asserts rather than
 * narrates: the pills are all `flex-1`, but the active tab's label raises its
 * min-content width, so with labels visible the pill edges *move* as the
 * highlight does — the targets shift under the finger mid-gesture. Equal-width
 * icons freeze the geometry for the whole slide.
 *
 * Driven through a **real router** with real child routes, because most of
 * what matters here is the interplay with routerLink: the active pill must be
 * genuinely router-active (a stubbed route leaves nothing active, and half
 * these specs would pass vacuously), a plain tap must still navigate through
 * the anchor, and the post-scrub click the browser sends to the *starting*
 * anchor must be swallowed rather than navigating backwards.
 */
@Component({ template: '' })
class BlankTabComponent {}

describe('tab bar slide-to-select', () => {
  let harness: RouterTestingHarness;
  let viewport: Viewport;
  let router: Router;
  let navigateSpy: jasmine.Spy;

  const experience = {
    id: 'exp-1',
    name: 'Tahoe Trip 2026',
    location: 'Lake Tahoe, CA',
    startDate: '2026-08-10',
    endDate: '2026-08-14',
    createdBy: 'me',
    members: [{ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const }],
  };

  /** The root fixture's element — the whole page, not just the routed tab. */
  function root(): HTMLElement {
    return harness.fixture.nativeElement as HTMLElement;
  }

  function pills(): HTMLAnchorElement[] {
    return Array.from(root().querySelectorAll('nav a'));
  }

  function nav(): HTMLElement {
    return root().querySelector('nav')!;
  }

  function label(text: string): HTMLElement | null {
    return pills()
      .flatMap((a) => Array.from(a.querySelectorAll('span')))
      .find((s) => s.textContent?.trim() === text) ?? null;
  }

  function css(target: HTMLElement): CSSStyleDeclaration {
    return viewport.document.defaultView!.getComputedStyle(target);
  }

  function centerOf(pill: HTMLElement): { x: number; y: number } {
    const rect = pill.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function pointer(type: string, x: number, y: number): void {
    nav().dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        isPrimary: true,
        button: 0,
        clientX: x,
        clientY: y,
      }),
    );
    harness.detectChanges();
  }

  function thumb(): HTMLElement | null {
    return root().querySelector('nav div[aria-hidden]');
  }

  /** The thumb measures itself in a requestAnimationFrame; wait one out. */
  async function frame(): Promise<void> {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    harness.detectChanges();
  }

  /** down on Chat, then a threshold-crossing move — scrub is now live. */
  function beginScrub(): { x: number; y: number } {
    const start = centerOf(pills()[0]);
    pointer('pointerdown', start.x, start.y);
    pointer('pointermove', start.x + 12, start.y);
    return start;
  }

  async function setup(width = 390, tab = 'chat'): Promise<void> {
    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          { provide: ExperienceContext, useValue: { experience, days: () => ['2026-08-10'] } },
          { provide: ExperienceDetailStore, useValue: experienceDetailStoreStub({ isCreator: signal(false) }) },
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: ExpensesStore, useValue: expensesStoreStub() },
          { provide: IdeasStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TimelinePhotoStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ExperienceChatStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ShoppingStore, useValue: { refresh: jasmine.createSpy('refresh') } },
        ],
      },
    });

    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'experiences/:id',
            component: ExperienceDetailComponent,
            children: [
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
      ],
    });

    harness = await RouterTestingHarness.create();
    router = TestBed.inject(Router);
    await harness.navigateByUrl(`/experiences/exp-1/${tab}`);
    harness.detectChanges();

    // Mounted after the first change detection, for the reason the collapse
    // spec records: ngAfterViewInit is what attaches the pointer listeners.
    // The ROOT fixture's element goes in — routeNativeElement is only the
    // routed tab stub, and the tab bar lives in its parent.
    viewport = createViewport(width);
    viewport.mount(harness.fixture.nativeElement);
    harness.detectChanges();

    navigateSpy = spyOn(router, 'navigate').and.callThrough();
  }

  afterEach(() => viewport?.destroy());

  it('previews the highlight under the finger without navigating', async () => {
    await setup();
    const target = centerOf(pills()[3]); // Ideas
    beginScrub();

    pointer('pointermove', target.x, target.y);
    await frame();

    // The gliding thumb carries the background now; the pill under the finger
    // only recolors its content. Both halves are asserted, because either one
    // alone looks like a working highlight in a screenshot and is not.
    const glider = thumb()!;
    expect(glider).withContext('the thumb should exist during a scrub').not.toBeNull();
    expect(glider.style.transform).toBe(`translateX(${pills()[3].offsetLeft}px)`);
    expect(pills()[3].className).toContain('text-white');
    expect(pills()[0].className).not.toContain('bg-indigo-600');
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.url).toBe('/experiences/exp-1/chat');
  });

  it('glides rather than snaps: the thumb is one element with a transition', async () => {
    await setup();
    beginScrub();
    await frame();

    // The whole point of the thumb. A class-swap highlight moves color between
    // separate elements and has nothing continuous to animate — which is what
    // read as "snapping rigidly to each link".
    expect(css(thumb()!).transitionDuration).toContain('0.15');
    expect(css(thumb()!).transitionProperty).toContain('transform');
  });

  it('freezes the pills at equal width while sliding (phone)', async () => {
    // Itinerary, not Chat — found by this spec's own precondition failing.
    // "Chat" is short enough that its labelled pill still fits flex-1's equal
    // share at 390px, so the reflow the label-hide exists to prevent never
    // happens from Chat. "Itinerary" is the widest label and the honest case.
    await setup(390, 'itinerary');

    // The precondition: the active pill really is wider at rest. If this ever
    // stops being true, the label-hide is dead weight and should go.
    const widthsBefore = pills().map((p) => p.getBoundingClientRect().width);
    expect(Math.max(...widthsBefore) - Math.min(...widthsBefore))
      .withContext('the active Itinerary pill should be wider at rest; if not, the label-hide has no job')
      .toBeGreaterThan(8);

    beginScrub();

    expect(css(label('Itinerary')!).display)
      .withContext('the active label must hide during a scrub')
      .toBe('none');
    const widths = pills().map((p) => p.getBoundingClientRect().width);
    expect(Math.max(...widths) - Math.min(...widths))
      .withContext(`pill widths during scrub: ${widths.map((w) => w.toFixed(1)).join(', ')}`)
      .toBeLessThan(2);
  });

  it('commits exactly one navigation, on release', async () => {
    await setup();
    const target = centerOf(pills()[3]);
    beginScrub();
    pointer('pointermove', target.x, target.y);

    pointer('pointerup', target.x, target.y);

    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy).toHaveBeenCalledWith(['/experiences', 'exp-1', 'ideas']);
  });

  it('swallows the click the browser fires at the starting anchor', async () => {
    await setup();
    const target = centerOf(pills()[3]);
    beginScrub();
    pointer('pointermove', target.x, target.y);
    pointer('pointerup', target.x, target.y);
    navigateSpy.calls.reset();

    // The browser delivers this to the anchor the gesture STARTED on — Chat —
    // which would navigate backwards off the tab the user just chose.
    pills()[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    harness.detectChanges();

    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('does nothing when released on the tab that is already active', async () => {
    await setup();
    const start = beginScrub();

    pointer('pointerup', start.x + 12, start.y);

    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('abandons cleanly on pointercancel', async () => {
    await setup();
    const target = centerOf(pills()[3]);
    beginScrub();
    pointer('pointermove', target.x, target.y);

    pointer('pointercancel', target.x, target.y);

    expect(navigateSpy).not.toHaveBeenCalled();
    // The highlight is the router's again, the thumb is gone, the labels back.
    expect(thumb()).toBeNull();
    expect(pills()[0].className).toContain('bg-indigo-600');
    expect(pills()[3].className).not.toContain('bg-indigo-600');
    expect(css(label('Chat')!).display).not.toBe('none');
  });

  it('leaves a plain tap navigating through the anchor, as it always has', async () => {
    await setup();
    const timeline = pills()[1];
    const at = centerOf(timeline);
    pointer('pointerdown', at.x, at.y);
    pointer('pointerup', at.x, at.y);

    timeline.click();
    await harness.fixture.whenStable();

    expect(router.url).toBe('/experiences/exp-1/timeline');
  });

  it('never enters a scrub on a vertical wobble', async () => {
    await setup();
    const start = centerOf(pills()[0]);
    pointer('pointerdown', start.x, start.y);
    pointer('pointermove', start.x + 4, start.y + 30);

    expect(css(label('Chat')!).display).not.toBe('none');
    expect(pills()[0].className).toContain('bg-indigo-600');
    expect(thumb()).toBeNull();
  });

  it('hides nothing at sm and above, where every label always shows', async () => {
    await setup(800);
    beginScrub();

    expect(css(label('Chat')!).display)
      .withContext('desktop labels are stable-width; hiding them there is pointless motion')
      .not.toBe('none');
    expect(css(label('Ideas')!).display).not.toBe('none');
  });
});
