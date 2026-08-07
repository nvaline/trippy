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
 */
@Component({
  selector: 'app-brand-mark',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': 'hostClass()' },
  template: `
    <img src="assets/images/trippy_logo_icon.png" alt="" [class]="markClass()" />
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
