import { Directive, HostListener, OnDestroy, input, output } from '@angular/core';

/** How long a press must be held. Long enough not to fire on a tap. */
export const LONG_PRESS_MS = 500;

/**
 * How far a finger may travel before the press is a scroll instead.
 *
 * A finger never holds perfectly still, so zero tolerance would cancel almost
 * every real long press; too much, and a flick down the conversation opens a
 * dialog. Ten CSS pixels is the usual platform figure.
 */
const MOVE_TOLERANCE_PX = 10;

/**
 * Fire an event when a press is held, and NOT when it is a tap or a scroll.
 *
 * Built for the chat bubble's delete gesture, which replaces the "×" on
 * touch-primary devices — so `disabled` matters as much as the gesture: on a
 * pointer device this must stay inert, because a mouse button held down for
 * half a second is not a request to delete anything.
 *
 * Deliberately NOT suppressing text selection wholesale. The chat template says
 * repeatedly that select-to-copy is worth protecting, so the caller decides
 * where the trade is worth making — here that is only on messages the viewer
 * can actually delete, which leaves copy intact on everyone else's.
 */
@Directive({
  selector: '[appLongPress]',
})
export class LongPressDirective implements OnDestroy {
  /** Inert unless this is true — see the class comment. */
  readonly appLongPress = input(false);
  readonly longPress = output<void>();

  private timer: ReturnType<typeof setTimeout> | null = null;
  private origin: { x: number; y: number } | null = null;

  @HostListener('pointerdown', ['$event'])
  protected onPointerDown(event: PointerEvent): void {
    // A mouse's right/middle button is not a long press, and a stylus barrel
    // press is not either; only a primary press starts the timer.
    if (!this.appLongPress() || !event.isPrimary || event.button !== 0) {
      return;
    }
    this.origin = { x: event.clientX, y: event.clientY };
    this.timer = setTimeout(() => {
      this.timer = null;
      this.origin = null;
      this.longPress.emit();
    }, LONG_PRESS_MS);
  }

  @HostListener('pointermove', ['$event'])
  protected onPointerMove(event: PointerEvent): void {
    if (!this.timer || !this.origin) {
      return;
    }
    const travelled = Math.hypot(event.clientX - this.origin.x, event.clientY - this.origin.y);
    if (travelled > MOVE_TOLERANCE_PX) {
      // It is a scroll. Cancelling here is what keeps a flick through the
      // conversation from opening a delete dialog under the thumb.
      this.cancel();
    }
  }

  @HostListener('pointerup')
  @HostListener('pointercancel')
  @HostListener('pointerleave')
  protected onPointerEnd(): void {
    this.cancel();
  }

  /**
   * Suppress the native callout while the gesture is armed.
   *
   * Without this, holding a bubble on a phone opens the browser's own menu over
   * the dialog this is about to raise. Only when armed, so a right-click on a
   * pointer device still gets its context menu.
   */
  @HostListener('contextmenu', ['$event'])
  protected onContextMenu(event: Event): void {
    if (this.appLongPress()) {
      event.preventDefault();
    }
  }

  ngOnDestroy(): void {
    this.cancel();
  }

  private cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.origin = null;
  }
}
