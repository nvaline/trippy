import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Experience } from './experience';
import { coverGradient } from './experience-cover';

/**
 * An experience's cover: its chosen photo, or a generated gradient (F-086).
 *
 * One component for four call sites — the dashboard card, the calendar row, the
 * map row and the detail hero — each of which hand-rolled its own `<img>` with
 * its own sizes and its own fallback. Four hand-rolled tags becoming one is
 * most of the reason this was worth doing beyond deleting the placeholder.
 *
 * The empty state renders **no `<img>` at all**. That is the point rather than
 * an implementation detail: an unset cover used to mean a request to
 * picsum.photos for a stranger's photograph, which is why the CSP carried two
 * entries for a host the product never wanted. A gradient costs nothing, cannot
 * fail to load, and cannot be someone else's.
 */
@Component({
  selector: 'app-experience-cover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (experience().coverUrl; as url) {
      <img
        [src]="url"
        [alt]="experience().name"
        loading="lazy"
        decoding="async"
        class="w-full h-full object-cover"
      />
    } @else {
      <!-- A gradient, not an image: no request, nothing to break, and it reads
           as designed rather than as something that failed to arrive. -->
      <span
        class="w-full h-full flex items-center justify-center text-center px-3"
        [style.background-image]="gradient()"
      >
        @if (showName()) {
          <span class="text-white font-semibold drop-shadow-sm" [class]="labelClass()">
            {{ experience().name }}
          </span>
        }
      </span>
    }
  `,
  host: { class: 'block w-full h-full overflow-hidden' },
})
export class ExperienceCoverComponent {
  readonly experience = input.required<Experience>();

  /** `sm` for list rows, `lg` for the dashboard card and the detail hero. */
  readonly size = input<'sm' | 'lg'>('lg');

  /**
   * The gradient's name label. Off only where the caller prints the name
   * itself — the dashboard's "Up next" hero writes it over the scrim, and a
   * second copy centred behind it reads as a rendering mistake.
   */
  readonly showName = input(true);

  protected readonly gradient = computed(() => coverGradient(this.experience().id));

  /**
   * The name is the only thing distinguishing two gradient covers at a glance,
   * so it scales with the tile rather than staying legible at one size and
   * illegible at the other.
   */
  protected readonly labelClass = computed(() =>
    this.size() === 'sm' ? 'text-[10px] leading-tight line-clamp-2' : 'text-lg leading-snug line-clamp-3',
  );
}
