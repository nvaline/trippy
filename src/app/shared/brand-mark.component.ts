import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type BrandMarkSize = 'sm' | 'md' | 'lg';

/**
 * The trippy brand: the pin, and the lowercase indigo wordmark as **live text**.
 *
 * Shared rather than repeated because the five signed-out screens had drifted
 * into three different brands (F-230): welcome showed a 128 px pin above a
 * 5xl lowercase wordmark; login showed a 176 px composite *image* with "Trippy"
 * capitalised and a tagline baked into the pixels; signup, forgot-password and
 * reset-password showed a bare 56 px pin with no wordmark at all. The in-app
 * header was a fourth scale. Walking from "Get Started" into the form it leads
 * to changed the logo, the capitalisation and the type treatment on
 * consecutive screens.
 *
 * Two consequences of the wordmark being text rather than pixels, both of
 * which the composite image got wrong: it themes (the baked-in version showed
 * a dark navy card edge on a white page in light mode, and dark-on-dark in
 * dark mode), and it scales without shipping a second asset.
 *
 * The image is `alt=""` on purpose — the word "trippy" is right beside it as
 * real text, so a non-empty alt would announce the brand twice.
 *
 * **One asset per size, at 2× (F-263).** This rendered a single 1024px,
 * 1,451,992-byte PNG at every size — 40px in the header — so every first-time
 * visitor paid 2.5× the entire JS bundle before anything appeared, on the
 * invite-link arrival the product most wants to keep. The component already
 * knows which size it is, so it picks the file directly rather than handing a
 * `srcset` to the browser to guess from. 2× only, because the extra ~4 kB a
 * 1× variant would save the header is not worth doubling the asset count; a
 * 2× image on a 1× screen simply downsamples.
 *
 * The 1024px master lives at `docs/brand/` and deliberately NOT in
 * `src/assets`, which `angular.json` copies wholesale — a file there ships
 * whether or not anything references it, which is how a 1.4 MB image survived
 * unnoticed. Regenerate with `scripts/brand-mark-sizes.ps1`.
 */
@Component({
  selector: 'app-brand-mark',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': 'hostClass()' },
  template: `
    <img
      [src]="markSrc()"
      alt=""
      [width]="markPx()"
      [height]="markPx()"
      [class]="markClass()"
    />
    <span [class]="wordmarkClass()">trippy</span>
  `,
})
export class BrandMarkComponent {
  /** `sm` in-app header · `md` auth forms · `lg` the welcome hero. */
  readonly size = input<BrandMarkSize>('sm');

  /** Pin above wordmark, centred — the hero arrangement. Inline otherwise. */
  readonly stacked = input(false);

  protected readonly hostClass = computed(() =>
    this.stacked() ? 'flex flex-col items-center text-center' : 'flex items-center gap-2',
  );

  /** The rendered edge, in CSS px — also the width/height attributes. */
  protected readonly markPx = computed(() => ({ sm: 40, md: 56, lg: 128 })[this.size()]);

  /**
   * The 2× file for this size. Named by their real pixel dimensions rather
   * than by `sm`/`md`/`lg`, so the file on disk states what it is and a
   * changed layout size cannot quietly leave the name lying.
   */
  protected readonly markSrc = computed(
    () => `assets/images/trippy_logo_icon-${{ sm: 80, md: 112, lg: 256 }[this.size()]}.png`,
  );

  protected readonly markClass = computed(() => {
    const shape = {
      sm: 'h-10 w-10 rounded-lg',
      md: 'h-14 w-14 rounded-xl',
      lg: 'h-32 w-32 rounded-2xl',
    }[this.size()];
    return `${shape} shrink-0${this.stacked() ? ' mb-4' : ''}`;
  });

  protected readonly wordmarkClass = computed(() => {
    const scale = { sm: 'text-xl', md: 'text-2xl', lg: 'text-5xl' }[this.size()];
    return `${scale} font-bold text-indigo-600 dark:text-indigo-400`;
  });
}
