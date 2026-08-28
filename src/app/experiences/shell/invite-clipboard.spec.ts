import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub } from '../../../testing/store-stubs';
import { TestBed } from '@angular/core/testing';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExperienceContext } from './experience-context';
import { ExperienceService } from '../../dashboard/experience.service';
import { AuthService } from '../../core/auth.service';
import { MemberInvitesService } from './member-invites.service';
import { memberInvitesServiceStub } from '../../../testing/store-stubs';

/**
 * What lands in the group chat when someone shares an invite (F-246).
 *
 * `copyInviteLink()` copied the bare URL, so the message was a naked UUID with
 * no words — and, until the same finding's `index.html` block, no preview
 * either: six real crawler user-agents fetching the live `/join/:token` URL all
 * measured 200, 1,666 bytes and zero og-tags.
 *
 * These two halves do different jobs and only one of them can name the trip.
 * The unfurl card is static and product-level, because unfurlers do not run
 * JavaScript and there is no prerendering — so *this* is the part that says
 * which experience, and it is also the part that works in clients rendering no
 * preview at all.
 */
describe('copyInviteLink (F-246)', () => {
  let written: string[];
  let shared: ShareData[];

  /** Stand in navigator.share, or remove it; restored after each spec. */
  function stubShare(present: boolean): void {
    Object.defineProperty(navigator, 'share', {
      value: present
        ? (data: ShareData) => {
            shared.push(data);
            return Promise.resolve();
          }
        : undefined,
      configurable: true,
      writable: true,
    });
  }

  afterEach(() => {
    // An own property shadows the prototype's; deleting it un-shadows rather
    // than leaving every later suite seeing this one's stub.
    delete (navigator as { share?: unknown }).share;
  });

  function build(experience: { name: string } | null): ExperienceDetailStore {
    written = [];
    shared = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (text: string) => { written.push(text); return Promise.resolve(); } },
      configurable: true,
    });

    TestBed.configureTestingModule({
      providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
        ExperienceDetailStore,
        { provide: ExperienceContext, useValue: { experienceId: 'e1', experience } },
        { provide: ExperienceService, useValue: {} },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: MemberInvitesService, useValue: memberInvitesServiceStub() },
      ],
    });
    return TestBed.inject(ExperienceDetailStore);
  }

  it('names the experience, so the message is not a naked UUID', async () => {
    const store = build({ name: 'Tahoe Trip 2026' });
    store.inviteLink.set('https://itrippy.net/join/abc123');

    await store.copyInviteLink();

    expect(written).toEqual(['Join "Tahoe Trip 2026" on trippy: https://itrippy.net/join/abc123']);
  });

  it('still contains the raw link, which is the part that has to work', async () => {
    // Chat clients linkify a URL inside a sentence; what would break the
    // feature is decorating it into something unclickable.
    const store = build({ name: 'Sarah & Michael’s Wedding' });
    store.inviteLink.set('https://itrippy.net/join/abc123');

    await store.copyInviteLink();

    expect(written[0]).toContain('https://itrippy.net/join/abc123');
  });

  it('falls back to the bare link rather than inventing a name', async () => {
    const store = build(null);
    store.inviteLink.set('https://itrippy.net/join/abc123');

    await store.copyInviteLink();

    expect(written).toEqual(['https://itrippy.net/join/abc123']);
  });

  it('copies nothing at all when there is no link yet', async () => {
    // The modal renders before getOrCreateInviteLink resolves, so the button
    // is reachable with inviteLink() still null.
    const store = build({ name: 'Tahoe Trip 2026' });

    await store.copyInviteLink();

    expect(written).toEqual([]);
    expect(store.inviteCopied()).toBeFalse();
  });

  describe('shareInviteLink (F-251)', () => {
    it('hands the OS share sheet the trip name and the link, separately', async () => {
      // title/text are F-246's second half through a better door: a target
      // that renders text names the trip, one that only takes the URL still
      // carries the link that has to work.
      stubShare(true);
      const store = build({ name: 'Tahoe Trip 2026' });
      store.inviteLink.set('https://itrippy.net/join/abc123');

      await store.shareInviteLink();

      expect(shared).toEqual([
        { title: 'trippy', text: 'Join "Tahoe Trip 2026" on trippy', url: 'https://itrippy.net/join/abc123' },
      ]);
    });

    it('a dismissed share sheet is NOT a failure', async () => {
      // Closing the sheet rejects the promise. A user changing their mind must
      // not produce an error banner (the F-239 rejection-path rule) — Copy is
      // sitting right beside the button for whatever they meant instead.
      stubShare(true);
      Object.defineProperty(navigator, 'share', {
        value: () => Promise.reject(new DOMException('canceled', 'AbortError')),
        configurable: true,
        writable: true,
      });
      const store = build({ name: 'Tahoe Trip 2026' });
      store.inviteLink.set('https://itrippy.net/join/abc123');

      await expectAsync(store.shareInviteLink()).toBeResolved();
      expect(store.inviteError()).toBeNull();
    });

    it('knows when the browser has no share sheet, so the template can offer Copy alone', () => {
      stubShare(false);
      const store = build({ name: 'Tahoe Trip 2026' });

      expect(store.canShareInvite).toBeFalse();
    });

    it('detects a share sheet that exists', () => {
      stubShare(true);
      const store = build({ name: 'Tahoe Trip 2026' });

      expect(store.canShareInvite).toBeTrue();
    });

    it('shares nothing when there is no link yet', async () => {
      stubShare(true);
      const store = build({ name: 'Tahoe Trip 2026' });

      await store.shareInviteLink();

      expect(shared).toEqual([]);
    });
  });
});
