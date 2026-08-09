/**
 * A real viewport for layout specs, because a narrow *element* is not a phone.
 *
 * Karma renders every fixture into its own browser window, which is whatever
 * width the launcher happened to open — 749px on the machine this was written
 * on. The obvious way to test a phone layout is to constrain the fixture's host
 * element (`nativeElement.style.width = '390px'`) and measure inside it. That
 * is what `dashboard-header-fit.spec.ts` did, and it is wrong in a way that
 * passes locally and fails in CI:
 *
 * **Media queries key off the viewport, never off an ancestor's width.** A
 * fixture squeezed into 390px still has `sm:` (640px) and up applying, so the
 * measured layout is the *desktop* one crammed into a phone-width box — a
 * combination that exists on no device. On the dashboard header that meant the
 * "+ New experience" button rendered in its 147px desktop form instead of the
 * 44px icon-only phone form, leaving 9.94px of slack in a 390px row. CI's Linux
 * Chrome, lacking the local system font, drew the wordmark ~4.6px wider, spent
 * the slack and overflowed. The header was never at fault; the harness was.
 *
 * So: mount the component in an iframe that is genuinely 390px wide. Media
 * queries then evaluate against a 390px viewport, `sm:` correctly does not
 * apply, and what gets measured is the layout a phone actually renders.
 *
 * The stylesheets are copied in as text rather than re-linked, so the harness
 * is synchronous and cannot half-load. If that copy ever fails the boxes all
 * measure ~0, which is why every spec using this should assert one known
 * dimension first — see `stylesheetReached()`.
 */

/** A live iframe viewport. Call `destroy()` in `afterEach`. */
export interface Viewport {
  /** The iframe's document — mount targets and `getComputedStyle` live here. */
  readonly document: Document;
  /** Puts an element inside the viewport, adopting it out of the test document. */
  mount(element: HTMLElement): void;
  /** True once a copied stylesheet has actually applied. */
  stylesheetReached(): boolean;
  destroy(): void;
}

/**
 * Every rule currently applying to the test document, flattened to text.
 *
 * `cssRules` throws on a cross-origin sheet; under Karma everything is served
 * from the same origin, so an empty result means something changed rather than
 * something is remote — the caller's guard assertion reports it.
 */
function collectCss(): string {
  return Array.from(document.styleSheets)
    .map((sheet) => {
      try {
        return Array.from(sheet.cssRules)
          .map((rule) => rule.cssText)
          .join('\n');
      } catch {
        return '';
      }
    })
    .join('\n');
}

/**
 * Opens an iframe of exactly `width` and returns a handle to it.
 *
 * `height` defaults to a tall phone so content does not produce a vertical
 * scrollbar; the root is `overflow: hidden` as well, since a classic scrollbar
 * narrows the layout viewport and would quietly move the breakpoint under test.
 */
export function createViewport(width: number, height = 844): Viewport {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;top:0;left:0;border:0;width:${width}px;height:${height}px`;
  document.body.appendChild(frame);

  // `document.write` on a fresh about:blank frame is synchronous, so there is
  // no load event to wait for and no window in which a spec could measure an
  // empty document.
  const doc = frame.contentDocument!;
  doc.open();
  doc.write('<!doctype html><html><head></head><body></body></html>');
  doc.close();

  const style = doc.createElement('style');
  style.textContent = collectCss();
  doc.head.appendChild(style);

  doc.documentElement.style.overflow = 'hidden';
  doc.body.style.margin = '0';

  return {
    document: doc,
    mount(element: HTMLElement) {
      doc.body.appendChild(element);
    },
    stylesheetReached() {
      // A probe rather than a byte count: Tailwind's `h-10` is 2.5rem, and it
      // resolves only if the copied CSS both arrived and applies in this frame.
      const probe = doc.createElement('div');
      probe.className = 'h-10';
      doc.body.appendChild(probe);
      const height = probe.getBoundingClientRect().height;
      probe.remove();
      return height === 40;
    },
    destroy() {
      frame.remove();
    },
  };
}
