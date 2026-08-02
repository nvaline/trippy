import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ExperienceContext } from '../experience-context';

@Component({
  selector: 'app-expenses-tab',
  templateUrl: './expenses-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpensesTabComponent {
  protected readonly context = inject(ExperienceContext);
}
