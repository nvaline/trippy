import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { isMe } from '../../dashboard/experience';
import { ExperienceDetailStore } from '../experience-detail.store';

@Component({
  selector: 'app-chat-tab',
  templateUrl: './chat-tab.component.html',
  imports: [FormsModule, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatTabComponent {
  protected readonly store = inject(ExperienceDetailStore);
  protected draft: string | null = '';

  protected isMe(member: { initials: string }): boolean {
    return isMe(member);
  }

  sendMessage() {
    this.store.sendMessage(this.draft ?? '');
    this.draft = '';
  }
}
