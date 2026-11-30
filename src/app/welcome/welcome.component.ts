import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BrandMarkComponent } from '../shared/brand-mark.component';
import { SIGNUPS_CLOSED_MESSAGE, SignupAvailability } from '../core/signup-availability';

/** One promise from the MVP, as the landing screen states it. */
interface WelcomeFeature {
  label: string;
  /** Tailwind classes for the icon disc — the dashboard shortcut treatment. */
  tint: string;
  /** SVG path `d` attributes, drawn into one 24×24 stroke icon. */
  paths: string[];
}

/**
 * The signed-out landing screen.
 *
 * It holds no navigation logic on purpose: both calls to action are
 * `routerLink`s. They used to be buttons wired to `getStarted()` and
 * `signIn()`, two methods with identical bodies that both navigated to
 * `/login` — so the primary CTA sent every new visitor to the sign-in form
 * (F-094). Naming the destination in the template is what makes that class of
 * mistake visible in review.
 *
 * The feature list is data rather than three hand-written blocks so the three
 * stay identical in structure; they were emoji glyphs, which each platform
 * drew in its own style and weight and none of which could be themed (F-105).
 */
@Component({
  selector: 'app-welcome',
  templateUrl: './welcome.component.html',
  imports: [RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WelcomeComponent {
  // Portfolio mode: with signups closed the demo takes the primary slot.
  protected readonly signupsOpen = inject(SignupAvailability).open;
  protected readonly closedMessage = SIGNUPS_CLOSED_MESSAGE;

  /** Tints match the dashboard's shortcut row, so the two screens rhyme. */
  protected readonly features: readonly WelcomeFeature[] = [
    {
      label: 'Shared photo & video timeline',
      tint: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400',
      paths: [
        'M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z',
        'M12 17a4 4 0 100-8 4 4 0 000 8z',
      ],
    },
    {
      label: 'Split expenses and settle up',
      tint: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400',
      paths: [
        'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
      ],
    },
    {
      label: 'Plan itineraries and ideas',
      tint: 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400',
      paths: ['M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z'],
    },
  ];
}
