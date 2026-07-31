import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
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
  protected draft: string | null = '';

  protected isMe(member: { id: string }): boolean {
    return this.store.isMe(member);
  }

  sendMessage() {
    this.store.sendMessage(this.draft ?? '');
    this.draft = '';
  }
}
