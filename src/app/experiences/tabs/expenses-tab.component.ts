import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ExperienceDetailStore } from '../experience-detail.store';

@Component({
  selector: 'app-expenses-tab',
  templateUrl: './expenses-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpensesTabComponent {
  protected readonly store = inject(ExperienceDetailStore);
}
