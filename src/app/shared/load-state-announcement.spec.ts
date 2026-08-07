import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExperienceLoadStateComponent } from './experience-load-state.component';
import { ExperienceService } from '../dashboard/experience.service';

/**
 * The one polite announcement in the app, and why it must stay polite (F-241).
 *
 * Every other message trippy renders is `role="alert"` — assertive — because
 * every other message answers something the user did: a save, a delete, a
 * retry, a submit. This one does not. The experience list fetch fails on its
 * own while the screen is rendering, so there is no task to interrupt and
 * nothing urgent to say; `role="status"` announces it at the next pause instead
 * of cutting in.
 *
 * It is the sole `role="status"` in the codebase, which makes it exactly the
 * kind of odd-one-out a later tidy-up "corrects" to match its neighbours. That
 * is what this spec is for. If it starts failing because someone changed the
 * role, the question to answer first is whether the *trigger* changed — this
 * component gaining a user-initiated failure path would genuinely make
 * `alert` right, and then this spec should be rewritten rather than deleted.
 */
describe('experience load state — announcement (F-241)', () => {
  let fixture: ComponentFixture<ExperienceLoadStateComponent>;
  let loading: ReturnType<typeof signal<boolean>>;
  let loadFailed: ReturnType<typeof signal<boolean>>;

  function region(): HTMLElement | null {
    return fixture.nativeElement.querySelector('[role="status"]');
  }

  beforeEach(async () => {
    loading = signal(false);
    loadFailed = signal(false);

    await TestBed.configureTestingModule({
      imports: [ExperienceLoadStateComponent],
      providers: [
        {
          provide: ExperienceService,
          useValue: { loading, loadFailed, load: jasmine.createSpy('load') },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExperienceLoadStateComponent);
    fixture.detectChanges();
  });

  it('announces a failed load politely rather than assertively', () => {
    loadFailed.set(true);
    fixture.detectChanges();

    expect(region()).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('announces the recovery instruction, not only the headline', () => {
    // The whole block carries the role, so a screen reader hears that it failed
    // *and* that there is a Try again button — the second half is the actionable
    // one, and a role on the headline alone would drop it.
    loadFailed.set(true);
    fixture.detectChanges();

    expect(region()!.textContent).toContain("Couldn't load your experiences");
    expect(region()!.textContent).toContain('Try again');
  });

  it('is absent while loading, so nothing is announced before there is news', () => {
    // A live region that exists during the load would announce the failure
    // *text* the moment it appeared — which is what we want — but a region
    // around the "Loading…" line would also announce a load that then
    // immediately succeeded. That is deliberately not wired up: doing it right
    // needs a busy/complete pair, not a second live region.
    loading.set(true);
    fixture.detectChanges();

    expect(region()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Loading your experiences…');
  });

  it('is absent once the content renders', () => {
    expect(region()).toBeNull();
  });
});
