import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { GettingThereTabComponent } from './getting-there-tab.component';
import { TravelPlansStore, TravelPlanInput } from './travel-plans.store';
import { ExperienceContext } from '../shell/experience-context';
import { travelPlansStoreStub } from '../../../testing/store-stubs';
import { TravelPlan } from './travel-board';

/**
 * The add-travel-plan sheet (design 12b), refused and accepted. Registered in
 * `scripts/form-contract.test.mjs` against this file.
 *
 * The refusals are per-kind: a flight needs both airports and both times, a
 * drive needs only an arrival estimate — and switching kinds must not leak
 * one kind's requirements onto the other. Every refusal keeps what was typed
 * (F-239) and names the missing thing.
 */
describe('getting there — the add sheet, refused and accepted', () => {
  let fixture: ComponentFixture<GettingThereTabComponent>;
  let saved: TravelPlanInput[];
  let saveResult: boolean;
  let plans: ReturnType<typeof signal<TravelPlan[]>>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };
  const ada = { id: 'ada', displayName: 'Ada', initials: 'AD', color: 'bg-teal-700', role: 'member' as const };

  const host = () => fixture.nativeElement as HTMLElement;
  const text = () => host().textContent ?? '';

  function field(id: string): HTMLInputElement {
    return host().querySelector(`#${id}`) as HTMLInputElement;
  }

  function type(id: string, value: string): void {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function button(label: string): HTMLButtonElement | undefined {
    return (Array.from(host().querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent!.trim().startsWith(label),
    );
  }

  async function submit(): Promise<void> {
    host().querySelector('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function openSheet(): Promise<void> {
    (host().querySelector('button[aria-label="Add your travel plan"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    saved = [];
    saveResult = true;
    plans = signal<TravelPlan[]>([]);

    await TestBed.configureTestingModule({
      imports: [GettingThereTabComponent],
      providers: [
        {
          provide: TravelPlansStore,
          useValue: travelPlansStoreStub({
            plans,
            myUserId: signal('me'),
            savePlan: (input: TravelPlanInput) => {
              saved.push(input);
              return Promise.resolve(saveResult);
            },
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experience: {
              id: 'e1',
              name: 'Tahoe',
              startDate: '2026-08-14',
              endDate: '2026-08-17',
              members: [me, ada],
            },
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: (id: string) => (id === 'me' ? me : ada),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(GettingThereTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await openSheet();
  });

  it('opens seeded with the selected chip’s day and share ON', () => {
    expect(field('travel-date').value).toBe('2026-08-14');
    const share = host().querySelector('input[name="shareWithGroup"]') as HTMLInputElement;
    expect(share.checked).withContext('sharing is the default; privacy is the opt-in').toBeTrue();
  });

  it('refuses a flight without airports, keeping everything typed', async () => {
    type('travel-flight-number', 'UA 1482');
    await submit();

    expect(saved).toEqual([]);
    expect(host().querySelector('[role="alert"]')?.textContent).toContain('origin and destination');
    expect(field('travel-flight-number').value).toBe('UA 1482');
  });

  it('refuses a flight with airports but no times, naming the times', async () => {
    type('travel-origin', 'SFO');
    type('travel-dest', 'RNO');
    await submit();

    expect(saved).toEqual([]);
    expect(text()).toContain('takeoff and landing times');
  });

  it('does not demand flight fields from a drive — kinds keep their own rules', async () => {
    button('Driving')!.click();
    fixture.detectChanges();
    await submit();

    // A drive is refused only for what a drive needs.
    expect(saved).toEqual([]);
    expect(text()).toContain('arrival estimate');
    expect(text()).not.toContain('origin and destination');
  });

  it('saves a valid flight uppercased and normalised, and closes', async () => {
    type('travel-flight-number', 'ua 1482');
    type('travel-origin', 'sfo');
    type('travel-origin-time', '09:05');
    type('travel-dest', 'rno');
    type('travel-dest-time', '10:22');
    await submit();

    expect(saved.length).toBe(1);
    expect(saved[0].flightNumber).toBe('UA 1482');
    expect(saved[0].originCode).toBe('SFO');
    expect(saved[0].destCode).toBe('RNO');
    expect(saved[0].direction).toBe('arrival');
    expect(saved[0].shared).toBeTrue();
    expect(host().querySelector('form')).withContext('closed on success').toBeNull();
  });

  it('stays open with everything intact when the STORE refuses', async () => {
    saveResult = false;
    type('travel-origin', 'SFO');
    type('travel-origin-time', '09:05');
    type('travel-dest', 'RNO');
    type('travel-dest-time', '10:22');
    await submit();

    expect(saved.length).toBe(1);
    expect(host().querySelector('form')).withContext('a refused save must not close over the entry').not.toBeNull();
    expect(field('travel-origin').value).toBe('SFO');
  });

  it('asks before discarding a dirty sheet, on every dismissal route', async () => {
    type('travel-flight-number', 'UA 1482');

    host().querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).toContain('Discard your changes?');
    button('Keep editing')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(field('travel-flight-number').value).withContext('nothing was lost').toBe('UA 1482');

    (host().querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    button('Discard')!.click();
    fixture.detectChanges();
    expect(host().querySelector('form')).toBeNull();
    expect(saved).toEqual([]);
  });

  it('closes without ceremony when nothing was entered', () => {
    (host().querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(host().querySelector('form')).toBeNull();
    expect(text()).not.toContain('Discard your changes?');
  });
});
