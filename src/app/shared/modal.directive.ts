import { AfterViewInit, Directive, ElementRef, OnDestroy, inject, output } from '@angular/core';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let nextId = 0;

/**
 * Turns a plain element into an accessible modal dialog.
 *
 * The app's five modals were bare divs: a screen reader was never told a dialog
 * had opened, Tab walked straight out into the page behind, and Esc did
 * nothing. Each one also had a click-to-dismiss backdrop with no keyboard
 * equivalent.
 *
 * Applied to the modal *panel* (not the backdrop), it:
 *  - marks the element `role="dialog" aria-modal="true"`
 *  - labels it from the first heading inside, so the dialog is announced by name
 *  - moves focus in on open and restores it to whatever was focused before,
 *    on close — otherwise focus falls back to the top of the document
 *  - keeps Tab and Shift+Tab cycling within the dialog
 *  - emits `dismiss` on Escape
 *
 * Hand-rolled rather than pulling in @angular/cdk's A11yModule for one
 * directive. If the app ever needs more CDK behaviour, cdkTrapFocus does the
 * trap-and-restore half of this and would be worth switching to.
 */
@Directive({
  selector: '[appModal]',
  host: {
    role: 'dialog',
    'aria-modal': 'true',
    tabindex: '-1',
    '(keydown)': 'onKeydown($event)',
  },
})
export class ModalDirective implements AfterViewInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Fired on Escape. Wire it to the same handler as the modal's Cancel/Close button. */
  readonly dismiss = output<void>();

  private previouslyFocused: HTMLElement | null = null;

  ngAfterViewInit(): void {
    this.previouslyFocused = document.activeElement as HTMLElement | null;

    const element = this.host.nativeElement;

    // Label the dialog from its own heading rather than making every call site
    // pass an id in by hand.
    const heading = element.querySelector('h1, h2, h3, h4');
    if (heading) {
      if (!heading.id) {
        heading.id = `modal-title-${nextId++}`;
      }
      element.setAttribute('aria-labelledby', heading.id);
    }

    // Prefer the first control; fall back to the dialog itself so focus is at
    // least inside it (the container is tabindex="-1" for exactly this).
    //
    // A dialog whose first control is *destructive* opts out by marking a safer
    // one with data-modal-initial-focus. The delete-experience dialog used to
    // open with focus on "Permanently delete", so the reflex Enter after a
    // dialog appears destroyed the trip and every photo in it (F-084).
    const preferred = element.querySelector<HTMLElement>('[data-modal-initial-focus]');
    const first = preferred ?? element.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? element).focus();
  }

  ngOnDestroy(): void {
    // The element that opened the modal may itself have been removed by now
    // (deleting an item closes its own modal), so only restore if it's still
    // in the document.
    if (this.previouslyFocused?.isConnected) {
      this.previouslyFocused.focus();
    }
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.dismiss.emit();
      return;
    }

    if (event.key !== 'Tab') {
      return;
    }

    const focusable = [...this.host.nativeElement.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.offsetParent !== null,
    );
    if (focusable.length === 0) {
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;

    // Wrap at both ends. Without this, Tab from the last control lands on the
    // browser chrome and then the page behind the overlay.
    if (event.shiftKey && (active === first || active === this.host.nativeElement)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
