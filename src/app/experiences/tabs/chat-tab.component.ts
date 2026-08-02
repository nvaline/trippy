import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ChatMessage, ExperienceMember } from '../../dashboard/experience';
import { ExperienceChatStore } from '../experience-chat.store';
import { ExperienceContext } from '../experience-context';
import { ExperienceDetailStore } from '../experience-detail.store';
import { ModalDirective } from '../../shared/modal.directive';

@Component({
  selector: 'app-chat-tab',
  templateUrl: './chat-tab.component.html',
  imports: [FormsModule, DatePipe, ModalDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full min-h-0' },
})
export class ChatTabComponent {
  protected readonly chat = inject(ExperienceChatStore);
  private readonly context = inject(ExperienceContext);
  // Only for selectItineraryItem below. The component mediates the chat ->
  // itinerary click-through so neither store has to know the other exists.
  private readonly itineraryStore = inject(ExperienceDetailStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected draft: string | null = '';

  protected readonly removedEventInfo = signal<{ deletedBy: ExperienceMember | null; deletedAt: Date } | null>(null);

  protected isMe(member: { id: string }): boolean {
    return this.context.isMe(member);
  }

  protected openItineraryItem(message: ChatMessage) {
    if (message.itineraryItemDeletedAt) {
      this.removedEventInfo.set({ deletedBy: message.itineraryItemDeletedBy, deletedAt: message.itineraryItemDeletedAt });
      return;
    }
    if (!message.itineraryItemId) {
      return;
    }

    this.itineraryStore.selectItineraryItem(message.itineraryItemId);
    this.router.navigate(['../itinerary'], { relativeTo: this.route });
  }

  protected closeRemovedEventInfo() {
    this.removedEventInfo.set(null);
  }

  async sendMessage(): Promise<void> {
    const text = this.draft ?? '';
    this.draft = '';

    const sent = await this.chat.sendMessage(text);
    if (!sent) {
      this.draft = text;
    }
  }
}
