import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ChatMessage, ExperienceMember } from '../../dashboard/experience';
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

  protected readonly removedEventInfo = signal<{ deletedBy: ExperienceMember | null; deletedAt: Date } | null>(null);

  protected isMe(member: { id: string }): boolean {
    return this.store.isMe(member);
  }

  protected openItineraryItem(message: ChatMessage) {
    if (message.itineraryItemDeletedAt) {
      this.removedEventInfo.set({ deletedBy: message.itineraryItemDeletedBy, deletedAt: message.itineraryItemDeletedAt });
      return;
    }
    if (!message.itineraryItemId) {
      return;
    }

    this.store.selectItineraryItem(message.itineraryItemId);
    this.router.navigate(['../itinerary'], { relativeTo: this.route });
  }

  protected closeRemovedEventInfo() {
    this.removedEventInfo.set(null);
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
