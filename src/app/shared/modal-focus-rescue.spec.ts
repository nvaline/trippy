import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalDirective } from './modal.directive';

/**
 * The focus rescue in ModalDirective (F-221's class).
 *
 * Every keyboard behaviour the directive provides — Escape closing, the Tab
 * trap — is bound to the dialog host, so it only works while focus is *inside*
 * the host. A control that removes itself when clicked (an inline edit swap, a
 * two-step confirm) drops focus to <body>, and from there one `@if` in a caller
 * has silently defeated the whole trap: Escape dead, Tab walking the page
 * behind the overlay.
 *
 * The rescue must also not overcorrect, and the two properties below are as
 * important as the rescue itself:
 *
 * - it refocuses the **dialog**, never the first control — after a swap the
 *   first control can be the destructive confirm, and focusing that recreates
 *   F-084's Enter-momentum delete;
 * - it never steals focus a caller placed deliberately, because it only acts
 *   when focus has genuinely fallen to <body>.
 */
@Component({
  template: `
    @if (open()) {
      <div appModal (dismiss)="dismissals = dismissals + 1">
        <h3>Test dialog</h3>
        @if (!swapped()) {
          <button class="swap" (click)="swapped.set(true)">Swap me</button>
        } @else {
          <button class="confirm">Destructive confirm</button>
        }
        <button class="stay">Stay</button>
        @if (extra()) {
          <span>unrelated content</span>
        }
      </div>
    }
  `,
  imports: [ModalDirective],
})
class HostComponent {
  readonly open = signal(true);
  readonly swapped = signal(false);
  readonly extra = signal(false);
  dismissals = 0;
}

describe('ModalDirective — focus rescue after a self-removing control', () => {
  let fixture: ComponentFixture<HostComponent>;

  function dialog(): HTMLElement {
    return fixture.nativeElement.querySelector('[role="dialog"]');
  }

  function button(cls: string): HTMLButtonElement {
    return fixture.nativeElement.querySelector(`button.${cls}`);
  }

  /**
   * Flush change detection and the MutationObserver callback. The observer is
   * outside Angular's zone, so `whenStable()` does not wait for it — a real
   * task tick does.
   */
  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  it('starts with focus inside the dialog, so the scenario below is real', () => {
    expect(dialog().contains(document.activeElement)).toBeTrue();
  });

  it('pulls focus back to the dialog when the focused control removes itself', async () => {
    const swap = button('swap');
    swap.focus();
    swap.click();
    await settle();

    // On the dialog itself — not <body>, where the keydown bindings are dead.
    expect(document.activeElement).toBe(dialog());
  });

  it('never lands the rescue on a control, which after a swap can be the destructive confirm', async () => {
    const swap = button('swap');
    swap.focus();
    swap.click();
    await settle();

    // The swapped-in "Destructive confirm" is now the first focusable; landing
    // there would mean the reflex Enter after the swap confirms it (F-084).
    expect(document.activeElement).not.toBe(button('confirm'));
  });

  it('keeps Escape working after the swap', async () => {
    const swap = button('swap');
    swap.focus();
    swap.click();
    await settle();

    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(fixture.componentInstance.dismissals)
      .withContext('Escape must still reach the dialog host after a control swap')
      .toBe(1);
  });

  it('does not steal focus a caller has placed', async () => {
    button('stay').focus();
    // A mutation while focus is legitimately inside the dialog: the observer
    // fires, sees focus is not on <body>, and must do nothing.
    fixture.componentInstance.extra.set(true);
    await settle();

    expect(document.activeElement).toBe(button('stay'));
  });
});
