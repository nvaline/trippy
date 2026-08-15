import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ChatMessage } from '../../dashboard/experience';
import { chatRows } from './chat-grouping';
import { ExperienceChatStore } from '../experience-chat.store';
import { ExperienceContext } from '../experience-context';
import { ReportSheetComponent } from '../../shared/report-sheet.component';
import { ItineraryStore } from '../itinerary.store';
import { ModalDirective } from '../../shared/modal.directive';

@Component({
  selector: 'app-chat-tab',
  templateUrl: './chat-tab.component.html',
  imports: [FormsModule, DatePipe, ModalDirective, ReportSheetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full min-h-0' },
})
export class ChatTabComponent {
  protected readonly chat = inject(ExperienceChatStore);
  protected readonly context = inject(ExperienceContext);

  /** F-271: which message the report sheet is open for. */
  protected readonly reportingMessageId = signal<string | null>(null);
  /** F-146: which message the delete confirmation is open for. */
  protected readonly confirmingDeleteId = signal<string | null>(null);
  // Only for selectItineraryItem below. The component mediates the chat ->
  // itinerary click-through so neither store has to know the other exists.
  private readonly itineraryStore = inject(ItineraryStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  // A signal, not a plain field: it is assigned after an await when a failed
  // send restores the text, and nothing would schedule change detection for a
  // plain field under zoneless.
  protected readonly draft = signal('');

  // The id, not the member (F-294): this is the "second signal" a store-level
  // fix could not reach — the template resolves it fresh on every read.
  protected readonly removedEventInfo = signal<{ deletedById: string | null; deletedAt: Date } | null>(null);

  /**
   * The message list as rendered: day separators, and per-message flags for
   * where a run of messages starts and ends (F-102). See `chat-grouping.ts` —
   * the arithmetic lives there so it can be tested without a fixture.
   */
  protected readonly rows = computed(() => chatRows(this.chat.messages()));

  private readonly messageList = viewChild<ElementRef<HTMLDivElement>>('messageList');
  private readonly injector = inject(Injector);

  /**
   * How close to the bottom counts as "reading the end of the thread". A live
   * message follows for someone there, and doesn't yank someone who has
   * deliberately scrolled up into history.
   */
  private static readonly PINNED_TO_BOTTOM_PX = 50;

  constructor() {
    // Messages load oldest-first into a container that starts at scrollTop 0,
    // so without this the tab opens on the first message the experience ever
    // received. afterNextRender rather than an effect: the list has to exist.
    afterNextRender(() => this.scrollToBottom());

    effect(() => {
      // Depend on the message list so this re-runs when one arrives — from the
      // composer or from the realtime channel.
      this.chat.messages();

      const element = this.messageList()?.nativeElement;
      if (!element || !this.isPinnedToBottom(element)) {
        return;
      }

      // The new message isn't in the DOM yet when the effect runs; wait for the
      // render that this signal read is about to trigger.
      afterNextRender(() => this.scrollToBottom(), { injector: this.injector });
    });
  }

  private isPinnedToBottom(element: HTMLElement): boolean {
    return (
      element.scrollHeight - element.scrollTop - element.clientHeight < ChatTabComponent.PINNED_TO_BOTTOM_PX
    );
  }

  private scrollToBottom(): void {
    const element = this.messageList()?.nativeElement;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  }

  /**
   * Pages older messages in while holding the reading position.
   *
   * Prepending grows the list *above* the viewport, so without compensation the
   * content the user was reading jumps down by the height of what arrived. The
   * auto-scroll effect leaves it alone (the user is scrolled up, not pinned to
   * the bottom), so this is the only thing moving scrollTop: capture the height
   * before, and after the new rows render, add the difference back.
   */
  protected async loadOlder(): Promise<void> {
    const before = this.messageList()?.nativeElement.scrollHeight ?? 0;
    await this.chat.loadOlderMessages();
    afterNextRender(
      () => {
        const element = this.messageList()?.nativeElement;
        if (element) {
          element.scrollTop += element.scrollHeight - before;
        }
      },
      { injector: this.injector },
    );
  }

  /**
   * Whether this viewer may delete this message (F-146).
   *
   * Three conditions, and the server enforces all three independently in
   * `delete_chat_message` — this only decides whether to *offer* the control,
   * because an affordance that fails on click is worse than an absent one.
   *
   *   * Not already deleted. A tombstone has nothing left to remove.
   *   * Not a system message. `author === null` marks one: they are the
   *     itinerary's own record rather than anyone's speech, and they tombstone
   *     themselves when their item goes.
   *   * Yours, or you are an organiser. The second is what gives F-271's report
   *     flow a remedy — before it, the organiser was told a message had been
   *     reported and could do nothing about it. Reads the ROLE (owner or
   *     admin), matching the server since F-144 migrated the RPC's gate from
   *     `created_by` to `is_experience_admin` — chat now moderates like the
   *     other three content kinds.
   */
  protected canDelete(message: ChatMessage): boolean {
    if (message.text === null || !message.authorId) {
      return false;
    }
    return this.isMe({ id: message.authorId }) || this.context.isOrganiser();
  }

  protected async deleteMessage(messageId: string): Promise<void> {
    this.confirmingDeleteId.set(null);
    await this.chat.deleteMessage(messageId);
  }

  protected isMe(member: { id: string }): boolean {
    return this.context.isMe(member);
  }

  protected openItineraryItem(message: ChatMessage) {
    if (message.itineraryItemDeletedAt) {
      this.removedEventInfo.set({ deletedById: message.itineraryItemDeletedById, deletedAt: message.itineraryItemDeletedAt });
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
    const text = this.draft();
    this.draft.set('');

    const sent = await this.chat.sendMessage(text);
    if (!sent) {
      this.draft.set(text);
    }
  }
}
