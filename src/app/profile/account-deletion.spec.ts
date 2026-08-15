import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AccountDeletionService } from './account-deletion.service';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * The gate in front of account deletion (F-243).
 *
 * This is the only action in the app that ends a person's access to everything
 * at once, and it cannot be undone by anyone — not by them, not by support.
 * So what is pinned here is not that deletion *works* (the e2e suite proves
 * that against a real database) but that it is **hard to do by accident**: the
 * word has to be typed, the final press is a separate one, and the component
 * re-checks both before calling rather than trusting a disabled button.
 */
describe('account deletion', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let calls: number;
  let rejectWith: Error | null;
  let solo: { id: string; name: string }[];

  async function render(): Promise<void> {
    calls = 0;
    rejectWith = null;

    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        { provide: BlocksService, useValue: blocksServiceStub() },
        provideRouter([]),
        {
          provide: AccountDeletionService,
          useValue: {
            soloOwnedExperiences: () => solo,
            deleteAccount: () => {
              calls++;
              return rejectWith ? Promise.reject(rejectWith) : Promise.resolve();
            },
          },
        },
        {
          provide: AuthService,
          useValue: {
            session: signal({ user: { email: 'me@example.test' } }),
            profile: signal({ display_name: 'Dana', avatar_url: null }),
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'me', venmo_handle: null, cashapp_handle: null, paypal_handle: null }),
            loadOwnNames: () => Promise.resolve({ first_name: 'Dana', last_name: 'Example' }),
            signOut: () => Promise.resolve(),
          },
        },
        { provide: ThemeService, useValue: { preference: signal('system'), setPreference: () => undefined } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
  }

  const buttons = (): HTMLButtonElement[] => Array.from(fixture.nativeElement.querySelectorAll('button'));
  const labelled = (text: string) => buttons().find((b) => b.textContent!.trim() === text);
  const confirmInput = () =>
    fixture.nativeElement.querySelector('#delete-confirm') as HTMLInputElement | null;

  async function settle(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function type(value: string): Promise<void> {
    const input = confirmInput()!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  beforeEach(() => {
    solo = [];
  });

  it('does not offer to continue until the word is typed', async () => {
    await render();
    labelled('Delete account')!.click();
    await settle();

    expect(labelled('Continue')!.disabled).withContext('nothing typed').toBeTrue();

    await type('delet');
    expect(labelled('Continue')!.disabled).withContext('close is not the word').toBeTrue();

    await type('delete');
    expect(labelled('Continue')!.disabled).toBeFalse();
  });

  it('accepts the word regardless of case or stray spaces', async () => {
    // Someone typing carefully into a scary box is not the person to punish
    // for a capital D.
    await render();
    labelled('Delete account')!.click();
    await settle();

    await type('  DELETE ');
    expect(labelled('Continue')!.disabled).toBeFalse();
  });

  it('keeps the final press behind a second, separate step', async () => {
    await render();
    labelled('Delete account')!.click();
    await settle();
    await type('delete');

    expect(labelled('Delete my account')).withContext('not offered on the first screen').toBeUndefined();

    labelled('Continue')!.click();
    await settle();

    expect(labelled('Delete my account')).toBeDefined();
    expect(calls).withContext('reaching the last screen deletes nothing').toBe(0);
  });

  it('deletes once the second step is confirmed', async () => {
    await render();
    labelled('Delete account')!.click();
    await settle();
    await type('delete');
    labelled('Continue')!.click();
    await settle();

    labelled('Delete my account')!.click();
    await settle();

    expect(calls).toBe(1);
  });

  it('names the trips that will be destroyed rather than handed on', async () => {
    // "Your account is deleted" does not tell someone their solo trip's photos
    // go with it, and that is the part nobody can restore.
    solo = [{ id: 'e1', name: 'Solo Kyoto' }];
    await render();
    labelled('Delete account')!.click();
    await settle();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Solo Kyoto');
    expect(text).toContain('deleted with you');
  });

  it('says what stays with the group, since that is the surprising half', async () => {
    await render();
    labelled('Delete account')!.click();
    await settle();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Deleted user');
    expect(text).withContext('expenses staying is the counter-intuitive part').toContain('Expenses you paid');
  });

  /**
   * The component's own re-checks, reached past the template.
   *
   * These exist because the DOM cannot reach them: the confirm input is gone by
   * the time the final button exists, so through the UI alone the guards are
   * unreachable — which is exactly what a guard against a non-UI path means.
   * Written after a fail-first run showed the DOM specs above passing happily
   * against a component with both guards deleted.
   */
  interface DeleteInternals {
    deleteStep: { set(value: 'warn' | 'confirm'): void };
    deleteTyped: { set(value: string): void };
    deleteAccount(): Promise<void>;
    proceedToFinalConfirmation(): void;
  }
  const internals = () => fixture.componentInstance as unknown as DeleteInternals;

  it('refuses to delete while still on the warning step', async () => {
    await render();
    internals().deleteTyped.set('delete');

    await internals().deleteAccount();

    expect(calls).withContext('the second step is a gate, not decoration').toBe(0);
  });

  it('refuses to delete when the word is not typed, even on the final step', async () => {
    await render();
    internals().deleteStep.set('confirm');
    internals().deleteTyped.set('');

    await internals().deleteAccount();

    expect(calls).withContext('a disabled button is a UI state, not a guarantee').toBe(0);
  });

  it('will not advance to the final step without the word', async () => {
    await render();
    // The modal has to be OPEN for this to mean anything: with it closed the
    // template renders nothing and "the final button is absent" is true
    // however broken the gate is. A first draft of this spec passed against a
    // component with the gate deleted, for exactly that reason.
    labelled('Delete account')!.click();
    await settle();
    expect(confirmInput()).withContext('the warning step is showing').not.toBeNull();

    internals().deleteTyped.set('');
    internals().proceedToFinalConfirmation();
    fixture.detectChanges();

    expect(labelled('Delete my account')).withContext('still on the warning step').toBeUndefined();
  });

  it('reports a failure without claiming anything was deleted', async () => {
    await render();
    labelled('Delete account')!.click();
    await settle();
    await type('delete');
    labelled('Continue')!.click();
    await settle();

    rejectWith = new Error('network');
    labelled('Delete my account')!.click();
    await settle();

    const alert = fixture.nativeElement.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('Nothing was changed');
    expect(labelled('Delete my account')).withContext('still offered, so a retry is possible').toBeDefined();
  });
});
