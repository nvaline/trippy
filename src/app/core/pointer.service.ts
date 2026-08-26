import { Injectable, signal } from '@angular/core';

/**
 * Whether this is a touch-primary device.
 *
 * `(hover: none) and (pointer: coarse)` rather than a width breakpoint, because
 * the question is about the INPUT, not the screen: a narrow desktop window
 * still has a mouse and should keep hover affordances, and a large tablet has
 * no hover and should not. A laptop with a touchscreen reports `hover: hover`
 * and is treated as a pointer device, which is correct — the mouse is there.
 *
 * One signal with two consumers, deliberately. The chat row uses it to decide
 * BOTH whether to draw the delete "×" and whether to arm the long-press, so the
 * two cannot drift into a state with neither (no way to delete) or both (a
 * gesture and a button competing for the same bubble).
 */
@Injectable({ providedIn: 'root' })
export class PointerService {
  private readonly _coarse = signal(false);

  /** True on a touch-primary device: no hover, coarse pointer. */
  readonly coarse = this._coarse.asReadonly();

  constructor() {
    // Guarded: matchMedia is missing in non-browser environments, and the
    // honest default there is "pointer device", which keeps the visible button
    // rather than a gesture nothing can perform.
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const query = window.matchMedia('(hover: none) and (pointer: coarse)');
    this._coarse.set(query.matches);
    // Tracked rather than read once: plugging a mouse into a tablet, or
    // detaching a 2-in-1's keyboard, changes the answer while the app is open.
    query.addEventListener?.('change', (event) => this._coarse.set(event.matches));
  }
}
