import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BrandMarkComponent } from '../shared/brand-mark.component';

/**
 * The signed-out landing screen.
 *
 * It holds no logic on purpose: both calls to action are `routerLink`s. They
 * used to be buttons wired to `getStarted()` and `signIn()`, two methods with
 * identical bodies that both navigated to `/login` — so the primary CTA sent
 * every new visitor to the sign-in form (F-094). Naming the destination in the
 * template is what makes that class of mistake visible in review.
 */
@Component({
  selector: 'app-welcome',
  templateUrl: './welcome.component.html',
  imports: [RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WelcomeComponent {}
