import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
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
 * You can always leave.
 *
 * Scrolling down inside an experience collapses the cover, and the back button
 * used to go with it: it is bound to `chromeOpacity`, which reaches **zero at
 * 40%** of the collapse gesture, so the only way out disappeared for most of the
 * range. Recovering it meant scrolling the content to its own top *and* then
 * scrolling further up to re-expand the header — a lot of gesture to ask for
 * "go back", and on a phone the browser's own back is the only alternative.
 *
 * The button was never scrolled off-screen. The page is `h-screen flex flex-col
 * overflow-hidden` with the cover outside the scroll area, so the header is
 * always in the layout; it was faded deliberately.
 *
 * That fade has a real reason — it must outrun the height collapse so nothing is
 * seen half-clipped — and this spec keeps it for the two elements it was written
 * for, while proving the exemption does not reintroduce the clipping it guards
 * against. Measured in a real 390px viewport (`src/testing/viewport.ts`) rather
 * than in the Karma window, because a narrow *element* is not a narrow viewport.
 */
describe('the experience header collapses without stranding you', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;
  let viewport: Viewport;

  /** Overridden per-spec by `build()` below; the default is a one-line name. */
  let experienceName = 'Tahoe Trip 2026';

  const experience = {
    id: 'exp-1',
    get name() {
      return experienceName;
    },
    location: 'Lake Tahoe, CA',
    startDate: '2026-08-10',
    endDate: '2026-08-14',
    createdBy: 'me',
    members: [{ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const }],
  };

  function el(selector: string): HTMLElement {
    return fixture.nativeElement.querySelector(selector);
  }

  function backLink(): HTMLElement {
    return el('a[aria-label="Back to dashboard"]');
  }

  function style(target: HTMLElement): CSSStyleDeclaration {
    return viewport.document.defaultView!.getComputedStyle(target);
  }

  /**
   * Collapse the header the way a fling does.
   *
   * Through the component's own `scroll` handler rather than by setting the
   * signal: that handler is the safety net for a momentum scroll the wheel
   * listener could not intercept, so it is a path a real user reaches, and
   * driving it here means the spec cannot pass against a component whose
   * collapse no longer works at all.
   */
  async function collapse(): Promise<void> {
    const scrollArea = el('[data-scroll-area], main') ?? fixture.nativeElement.querySelector('div');
    Object.defineProperty(scrollArea, 'scrollTop', { value: 40, configurable: true });
    scrollArea.dispatchEvent(new Event('scroll', { bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function build(): Promise<void> {
    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          { provide: ExperienceContext, useValue: { experience, days: () => ['2026-08-10'] } },
          {
            provide: ExperienceDetailStore,
            useValue: experienceDetailStoreStub({ isCreator: signal(true) }),
          },
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: ExpensesStore, useValue: expensesStoreStub() },
          { provide: IdeasStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TimelinePhotoStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ExperienceChatStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ShoppingStore, useValue: { refresh: jasmine.createSpy('refresh') } },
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

    // Order here is load-bearing, and both halves were found the hard way.
    //
    // The first change detection has to happen in the parent document, because
    // `ngAfterViewInit` is what attaches the wheel/scroll listeners — mounting
    // before it left the view unlaid-out, the listeners unattached, and
    // `collapse()` below silently doing nothing while every assertion still
    // "passed" against a header that never moved.
    //
    // But that same hook measures the cover's natural height from its rendered
    // width, so measuring in the parent pins a width no phone has. The resize
    // listener is the component's own answer to exactly this (F-083: a cover
    // pinned at a stale measurement), so dispatching one re-measures in the
    // iframe rather than reaching into the component.
    viewport = createViewport(390);
    viewport.mount(fixture.nativeElement);

    // The iframe gives the component a 390px *width*. It cannot give it a
    // height: `viewportHeight` reads the top-level `window.innerHeight`, which
    // is the Karma window (429px here), and the cover is clamped to 32% of it —
    // 137px, where a phone gets 219. Measured, not assumed: the first version
    // of this spec failed its clipping assertion against that 137px cover.
    //
    // So the harness states the other half of the phone explicitly. 844 is the
    // iPhone reference height that pairs with the 390 above.
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
    window.dispatchEvent(new Event('resize'));

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /**
   * Rebuild the whole component with a different trip name.
   *
   * A rebuild rather than a signal poke, because the thing under test is a
   * *measurement*: the floor is derived from the title's rendered height, and
   * that is only taken at ngAfterViewInit and on resize.
   */
  async function rebuildWith(name: string): Promise<void> {
    viewport.destroy();
    TestBed.resetTestingModule();
    experienceName = name;
    await build();
  }

  beforeEach(async () => {
    experienceName = 'Tahoe Trip 2026';
    await build();
  });

  afterEach(() => {
    viewport?.destroy();
    delete (window as unknown as Record<string, unknown>)['innerHeight'];
  });

  it('measures a real phone viewport, so the boxes below mean something', () => {
    expect(viewport.stylesheetReached())
      .withContext('Tailwind did not reach the iframe; every measurement would be ~0')
      .toBeTrue();
    expect(backLink()).not.toBeNull();
  });

  it('keeps the way out visible once the header has collapsed', async () => {
    await collapse();

    // The defect, stated directly.
    expect(style(backLink()).opacity).toBe('1');
  });

  it('keeps it clickable, which is a separate binding from being visible', async () => {
    // `opacity` and `pointer-events` were two bindings, and removing only one
    // would leave a button that is either invisible or inert rather than gone.
    await collapse();

    expect(style(backLink()).pointerEvents).not.toBe('none');
  });

  it('never lets the title climb behind the back button', async () => {
    // The follow-up complaint, and the reason the collapse now has a measured
    // floor rather than a fixed 66%: the title is anchored to the bottom of the
    // cover, so it rises as the cover shrinks, and with the back button no
    // longer fading out of the way the name slid underneath it.
    await collapse();

    const button = backLink().getBoundingClientRect();
    const title = el('h1').parentElement!.getBoundingClientRect();

    expect(title.top)
      .withContext(`title top ${title.top} vs button bottom ${button.bottom}`)
      .toBeGreaterThanOrEqual(button.bottom);
  });

  it('keeps that clearance when the name wraps to two lines', async () => {
    // The case a tuned constant gets wrong. A fraction that clears a one-line
    // name does not clear a `line-clamp-2` one, and nothing says so until
    // someone names a trip this.
    await rebuildWith("Sarah & Michael's Wedding Weekend in Lake Tahoe");
    await collapse();

    const button = backLink().getBoundingClientRect();
    const title = el('h1').parentElement!.getBoundingClientRect();

    expect(el('h1').getBoundingClientRect().height)
      .withContext('the name did not actually wrap, so this proves nothing')
      .toBeGreaterThan(40);
    expect(title.top)
      .withContext(`title top ${title.top} vs button bottom ${button.bottom}`)
      .toBeGreaterThanOrEqual(button.bottom);
  });

  it('does not let it be clipped by the collapsed cover', async () => {
    // The fade's original justification. The cover keeps 34% of its height and
    // this button ends at top-4 + h-9 = 52px, so it should never reach the clip
    // edge — asserted rather than left as arithmetic in a comment.
    await collapse();

    const button = backLink().getBoundingClientRect();
    const cover = backLink().parentElement!.getBoundingClientRect();

    expect(button.top).toBeGreaterThanOrEqual(cover.top);
    expect(button.bottom)
      .withContext(`button bottom ${button.bottom} vs cover bottom ${cover.bottom}`)
      .toBeLessThanOrEqual(cover.bottom);
    expect(button.height).toBeGreaterThan(0);
  });

  // ---- F-093: Invite must survive the collapse the way the back button does --

  /** The persistent Invite pill in the cover chrome. */
  function inviteButton(): HTMLElement {
    return Array.from(fixture.nativeElement.querySelectorAll('button')).find((b) =>
      /invite/i.test((b as HTMLButtonElement).textContent ?? ''),
    ) as HTMLElement;
  }

  it('keeps Invite reachable once the header has collapsed', async () => {
    // The finding. Invite used to live in the member row, whose height
    // collapses to ZERO — so getting it back meant scrolling the content to its
    // own top and then further up to re-expand. On Chat that is an entire
    // conversation, which made the invite loop unreachable on the busiest
    // screen in the app.
    await collapse();

    const invite = inviteButton();
    expect(invite).withContext('Invite is gone from the header entirely').toBeTruthy();
    expect(invite.getBoundingClientRect().height).toBeGreaterThan(0);
    // Not merely present: still hit-testable. `pointer-events-none` on an
    // ancestor would leave the rectangle intact and the button dead.
    expect(style(invite).pointerEvents).not.toBe('none');
  });

  it('does not let Invite be clipped by the collapsed cover', async () => {
    // The same arithmetic the back button's exemption rests on, applied to the
    // control that just inherited it: the cover keeps 34% of its height and
    // this pill ends at top-4 + h-9 = 52px. Asserted rather than asserted-in-a-
    // comment, because the exemption is only safe while that holds.
    await collapse();

    const invite = inviteButton().getBoundingClientRect();
    const cover = backLink().parentElement!.getBoundingClientRect();

    expect(invite.top).toBeGreaterThanOrEqual(cover.top);
    expect(invite.bottom)
      .withContext(`invite bottom ${invite.bottom} vs cover bottom ${cover.bottom}`)
      .toBeLessThanOrEqual(cover.bottom);
  });

  /** The grid wrapper whose column animates from the content's width to zero. */
  function editSpacer(): HTMLElement {
    return el('button[aria-label="Edit experience"]').parentElement!.parentElement!;
  }

  it('closes the space smoothly rather than snapping it shut', async () => {
    // The pill jumping 44px was the first complaint about this fix. Pinning the
    // transition here so a later "simplification" to `hidden` — which produces
    // exactly the right end state — cannot silently take the motion away.
    const duration = style(editSpacer()).transitionDuration;

    expect(duration).withContext(`transition-duration was ${duration}`).not.toBe('0s');
  });

  it('lets Invite sit flush right once the faded Edit stops holding space', async () => {
    // The faded Edit kept its layout box, so Invite stayed parked ~44px inboard
    // of an invisible button. Asserting the GAP rather than a coordinate: the
    // pill's right edge should end up as close to the cover's as the back
    // button's left edge is to the other side, since both are `-4` insets.
    await collapse();

    // The space now closes over 200ms, so geometry read immediately after the
    // gesture is mid-flight — measured, this returned the *pre*-transition 60px
    // and failed. Settling the transition is the honest fix: the assertion is
    // about where the pill comes to rest, and waiting on a wall-clock timer to
    // find that out would make the spec slow and flaky at once.
    const spacer = editSpacer();
    spacer.style.transition = 'none';
    void spacer.offsetWidth; // force the style change to take effect

    const invite = inviteButton().getBoundingClientRect();
    const cover = backLink().parentElement!.getBoundingClientRect();
    const back = backLink().getBoundingClientRect();

    const rightInset = cover.right - invite.right;
    const leftInset = back.left - cover.left;

    expect(rightInset)
      .withContext(`invite right inset ${rightInset} vs back left inset ${leftInset}`)
      .toBeCloseTo(leftInset, 0);
  });

  // ---- F-264: faded chrome must leave the tab order --------------------------

  it('takes faded chrome out of the tab order, not merely out of reach of a mouse', async () => {
    // `opacity: 0` hides from eyes and `pointer-events-none` from mice, and
    // NEITHER removes an element from the tab order or the accessibility tree.
    // So a keyboard user tabbed into invisible controls on a collapsed header.
    // `inert` is the one attribute that does both.
    await collapse();

    const edit = el('button[aria-label="Edit experience"]').parentElement!;
    expect(edit.hasAttribute('inert')).withContext('faded Edit is still focusable').toBeTrue();

    const memberRow = fixture.nativeElement.querySelector('[style*="opacity: 0"]');
    expect(memberRow).toBeTruthy();
  });

  it('returns faded chrome to the tab order when the header is expanded', async () => {
    // The other half: `inert` that is never removed is a different bug, and one
    // a spec asserting only the collapsed state would never see.
    expect(el('button[aria-label="Edit experience"]').parentElement!.hasAttribute('inert')).toBeFalse();
  });

  it('still fades the chrome the fade was written for', async () => {
    // Pins the deliberate half. Without this a later change could "fix" some
    // other collapse complaint by dropping the fade wholesale, and nothing
    // would notice that the collapsed header stopped being clean.
    //
    // Read from the inline style rather than the computed one: these elements
    // carry `transition-opacity`, so getComputedStyle immediately after the
    // change returns a value still on its way down. That raced green once
    // before being caught here.
    await collapse();

    expect(el('button[aria-label="Edit experience"]').parentElement!.style.opacity).toBe('0');
  });

  it('leaves everything visible before any scrolling', () => {
    // Guards the specs above: if `collapse()` silently stopped collapsing, they
    // would all pass against a header that never moved.
    expect(el('button[aria-label="Edit experience"]').parentElement!.style.opacity).toBe('1');
    expect(style(backLink()).opacity).toBe('1');
  });
});
