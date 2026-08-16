import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { SupabaseService } from './supabase.service';
import { VersionGateService } from './version-gate.service';
import { AppComponent } from '../app.component';

/**
 * The version lever (WP-A5 / AS-23).
 *
 * The load-bearing property is that the web build is NEVER gated — the gate
 * must not query, block, or otherwise touch a signed-out web user — and that
 * every failure mode fails OPEN. The block only fires for a native build
 * provably below the floor.
 */
describe('VersionGateService (WP-A5)', () => {
  // environment is a mutable object; save and restore the native fields so a
  // native-path test never leaks into the next.
  const saved = {
    nativeBuild: environment.nativeBuild,
    nativePlatform: environment.nativePlatform,
  };

  let queried: boolean;
  let response: { data: { min_build: number } | null; error: unknown };

  function build(): VersionGateService {
    queried = false;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        VersionGateService,
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: () => {
                queried = true;
                return {
                  select: () => ({
                    eq: () => ({ maybeSingle: () => Promise.resolve(response) }),
                  }),
                };
              },
            },
          },
        },
      ],
    });
    return TestBed.inject(VersionGateService);
  }

  afterEach(() => {
    environment.nativeBuild = saved.nativeBuild;
    environment.nativePlatform = saved.nativePlatform;
  });

  it('never queries or blocks on a web build (nativeBuild null)', async () => {
    environment.nativeBuild = null;
    environment.nativePlatform = null;
    const gate = build();

    await gate.check();

    expect(queried).withContext('the web build must not touch the database').toBeFalse();
    expect(gate.blocked()).toBeFalse();
  });

  it('does not block a native build at or above the floor', async () => {
    environment.nativeBuild = 42;
    environment.nativePlatform = 'ios';
    response = { data: { min_build: 42 }, error: null };
    const gate = build();

    await gate.check();

    expect(gate.blocked()).toBeFalse();
  });

  it('blocks a native build below the floor', async () => {
    environment.nativeBuild = 41;
    environment.nativePlatform = 'ios';
    response = { data: { min_build: 42 }, error: null };
    const gate = build();

    await gate.check();

    expect(gate.blocked()).toBeTrue();
  });

  it('fails OPEN on a fetch error — a version check must not brick the app', async () => {
    environment.nativeBuild = 1;
    environment.nativePlatform = 'android';
    response = { data: null, error: { message: 'network down' } };
    const gate = build();

    await gate.check();

    expect(gate.blocked()).toBeFalse();
  });

  it('fails OPEN when the row is missing', async () => {
    environment.nativeBuild = 1;
    environment.nativePlatform = 'android';
    response = { data: null, error: null };
    const gate = build();

    await gate.check();

    expect(gate.blocked()).toBeFalse();
  });
});

describe('AppComponent — the forced-upgrade overlay (WP-A5)', () => {
  let fixture: ComponentFixture<AppComponent>;
  let blocked: ReturnType<typeof signal<boolean>>;
  let storeUrl: string | null;

  async function render(): Promise<HTMLElement> {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter([]),
        {
          provide: VersionGateService,
          useValue: {
            blocked: blocked.asReadonly(),
            get storeUrl() {
              return storeUrl;
            },
            check: () => Promise.resolve(),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    blocked = signal(false);
    storeUrl = null;
  });

  it('renders the app (router outlet), not the overlay, when not blocked', async () => {
    const host = await render();
    expect(host.querySelector('router-outlet')).not.toBeNull();
    expect(host.querySelector('app-dead-end')).toBeNull();
  });

  it('replaces the app entirely with the dead end when blocked', async () => {
    blocked.set(true);
    const host = await render();
    expect(host.querySelector('router-outlet')).withContext('the stale app must be removed, not just covered').toBeNull();
    expect(host.querySelector('app-dead-end')).not.toBeNull();
    expect(host.textContent).toContain('Time to update trippy');
  });

  it('shows the update link only when a store URL is configured — no dead button', async () => {
    blocked.set(true);
    storeUrl = null;
    let host = await render();
    expect(host.querySelector('a[href]')).withContext('no URL yet → no button (F-106)').toBeNull();

    storeUrl = 'https://apps.apple.com/app/id000';
    host = await render();
    const link = host.querySelector('a[href]') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('https://apps.apple.com/app/id000');
  });
});
