import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { JoinComponent } from './join.component';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceService } from '../dashboard/experience.service';

/**
 * What a stranger sees on an invite link (F-245).
 *
 * The finding was not a bug in this component — it was that this component
 * never rendered. `authGuard` on the route sent every signed-out visitor to
 * `/login` first, so the app's only growth loop asked people to sign in to an
 * account they did not have. These specs pin the page that now exists in that
 * gap, and `scripts/invite-route.test.mjs` pins that the guard stays off.
 */
describe('invite preview', () => {
  let fixture: ComponentFixture<JoinComponent>;
  let previewRow: Record<string, unknown> | null;
  let joinCalls: string[];
  let userId: string | null;

  async function render(token = 'abc123'): Promise<void> {
    joinCalls = [];

    await TestBed.configureTestingModule({
      imports: [JoinComponent],
      providers: [
        // A destination for the signed-in path. With an empty config the
        // navigation rejects, the component's catch fires, and the page shows
        // its error state — which looks exactly like a broken join.
        provideRouter([{ path: 'experiences/:id', children: [] }]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['token', token]]) } } },
        { provide: AuthService, useValue: { userId: () => userId } },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              rpc: () => Promise.resolve({ data: previewRow ? [previewRow] : [], error: null }),
            },
          },
        },
        {
          provide: ExperienceService,
          useValue: {
            joinByToken: (t: string) => {
              joinCalls.push(t);
              return Promise.resolve({ id: 'e1' });
            },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(JoinComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const text = () => fixture.nativeElement.textContent as string;
  const link = (href: string) =>
    fixture.nativeElement.querySelector(`a[href^="${href}"]`) as HTMLAnchorElement | null;

  beforeEach(() => {
    userId = null;
    previewRow = {
      status: 'valid',
      experience_name: 'Tahoe Trip 2026',
      inviter_name: 'Alex',
      member_count: 3,
    };
  });

  it('names the trip and the inviter to someone with no account', async () => {
    await render();

    expect(text()).toContain('Alex invited you to');
    expect(text()).toContain('Tahoe Trip 2026');
    expect(text()).withContext('social proof, and it is free from the same query').toContain('3 people are');
  });

  it('leads with creating an account, carrying the token back', async () => {
    // The interim already fixed the login screen's copy; this is the screen
    // before it, and the returnUrl is what makes signing up finish the join.
    await render('tok-42');

    const signup = link('/signup');
    expect(signup).not.toBeNull();
    expect(signup!.getAttribute('href')).toContain('returnUrl=%2Fjoin%2Ftok-42');
    expect(signup!.textContent).toContain('Create an account');
  });

  it('does not try to join for someone who is signed out', async () => {
    await render();

    expect(joinCalls).withContext('the RPC would refuse anon anyway; the page must not ask').toEqual([]);
  });

  it('says an expired invite is expired, without naming the trip', async () => {
    // Minimal disclosure: a dead token stops answering questions about the
    // trip. The server enforces this by returning nulls; the page must not
    // invent a name from somewhere else either.
    previewRow = { status: 'expired', experience_name: null, inviter_name: null, member_count: null };
    await render();

    expect(text()).toContain('This invite has expired');
    expect(text()).not.toContain('Tahoe Trip 2026');
  });

  it('says an unknown token is not valid', async () => {
    previewRow = { status: 'invalid', experience_name: null, inviter_name: null, member_count: null };
    await render();

    expect(text()).toContain("isn't valid");
  });

  it('still joins immediately for someone signed in', async () => {
    userId = 'me';
    await render('tok-9');

    expect(joinCalls).toEqual(['tok-9']);
  });

  it('names the trip while joining, rather than showing a bare spinner', async () => {
    userId = 'me';
    await render();

    expect(text()).toContain('Joining Tahoe Trip 2026');
  });
});
