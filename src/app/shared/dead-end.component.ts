import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * The one way a dead end looks (F-106).
 *
 * Four dead-end states once had four treatments — the invalid-invite screen
 * had no chrome at all — and the drift came from each screen hand-rolling its
 * own centered block. This is `experience-load-state`'s failed-load treatment
 * (icon circle, bold heading, quiet copy, action below) extracted so the next
 * dead end starts from the pattern instead of from nothing.
 *
 * Two tones, chosen by what the state IS rather than how bad it feels:
 * `error` (rose) for something that went wrong and might work on retry;
 * `info` (gray) for a fact — a deleted trip, a link that never existed —
 * where alarm styling would read as something else to fix.
 *
 * Actions are projected, not configured: every site pairs different links
 * and buttons, and a slot keeps this component out of the routing business.
 */
@Component({
  selector: 'app-dead-end',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div role="status" class="flex flex-col items-center justify-center text-center py-16 px-8">
      @if (tone() === 'error') {
        <div class="h-14 w-14 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-500 dark:text-rose-400 flex items-center justify-center mb-4">
          <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.73-3l-6.93-12a2 2 0 00-3.46 0l-6.93 12a2 2 0 001.73 3z" />
          </svg>
        </div>
      } @else {
        <div class="h-14 w-14 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-400 dark:text-gray-500 flex items-center justify-center mb-4">
          <svg class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
      }
      <p class="text-gray-900 dark:text-gray-100 font-semibold mb-1">{{ heading() }}</p>
      @if (message(); as text) {
        <p class="text-sm text-gray-500 dark:text-gray-400 mb-4 max-w-sm">{{ text }}</p>
      }
      <ng-content />
    </div>
  `,
})
export class DeadEndComponent {
  readonly heading = input.required<string>();
  readonly message = input<string | null>(null);
  readonly tone = input<'error' | 'info'>('info');
}
