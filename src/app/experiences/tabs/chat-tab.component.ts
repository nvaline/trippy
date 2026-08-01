import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ExperienceDetailStore } from '../experience-detail.store';

@Component({
  selector: 'app-chat-tab',
  templateUrl: './chat-tab.component.html',
  imports: [FormsModule, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full min-h-0' },
})
export class ChatTabComponent {
  protected readonly store = inject(ExperienceDetailStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected draft: string | null = '';

  protected isMe(member: { id: string }): boolean {
    return this.store.isMe(member);
  }

  protected openItineraryItem(itemId: string) {
    this.store.selectItineraryItem(itemId);
    this.router.navigate(['../itinerary'], { relativeTo: this.route });
  }

  async sendMessage(): Promise<void> {
    const text = this.draft ?? '';
    this.draft = '';

    const sent = await this.store.sendMessage(text);
    if (!sent) {
      this.draft = text;
    }
  }
}
