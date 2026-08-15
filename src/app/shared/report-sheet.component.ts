import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ModalDirective } from './modal.directive';
import { REPORT_REASONS, ReportKind, ReportReason, ReportService } from '../core/report.service';
import { describeWriteError } from '../core/supabase-error';
import { BlocksService } from '../friends/blocks.service';

/**
 * One sheet for reporting anything (F-271).
 *
 * Five surfaces can report — a photo, a comment, a chat message, an idea, a
 * member — and five bespoke dialogs would drift apart in copy and in what they
 * promise. This is the only place that wording exists.
 *
 * Uses `appModal`, which already provides `role="dialog"`, focus trapping,
 * Esc-to-dismiss and focus restoration. The app had five bare divs before that
 * directive existed; this is not going to be the sixth.
 */
@Component({
  selector: 'app-report-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, ModalDirective],
  template: `
    <div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <!-- A real button rather than a div with a click handler: the app's five
           other modals already do this, and it is what makes dismissing by
           backdrop reachable from a keyboard and announced at all. -->
      <button
        type="button"
        class="absolute inset-0 bg-black/50 cursor-default"
        aria-label="Close"
        (click)="closed.emit()"
      ></button>
      <div
        appModal
        (dismiss)="closed.emit()"
        class="relative bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-sm max-h-[85vh] overflow-y-auto p-5"
      >
        @if (sent()) {
          <h3 class="text-lg font-bold text-indigo-600 dark:text-indigo-400 mb-1">Report sent</h3>
          <!--
            Says only what actually happened. There is no moderation team and no
            review queue, so promising one would be a service level nobody is on
            the hook for. What IS true: the trip's organiser has been told
            (without being told who reported it), and leaving is available and
            immediate — which is the member's own remedy and does not depend on
            anyone acting.
          -->
          <p class="text-sm text-gray-600 dark:text-gray-400 mb-4">
            The trip's organiser has been notified, without your name. Your report is recorded.
          </p>
          <p class="text-sm text-gray-600 dark:text-gray-400 mb-5">
            If you'd rather not be in this trip, you can leave it at any time from the members list —
            that takes effect immediately.
          </p>
          <!--
            The block offer appears only for member reports, and only because
            the capability exists (AS-10) — this file's standing rule. Blocking
            is the reporter's own immediate remedy, the thing the paragraph
            above could not offer before: it needs nobody to act.
          -->
          @if (kind() === 'member' && !blockedNow()) {
            <button
              type="button"
              (click)="blockReported()"
              [disabled]="blocking()"
              class="w-full mb-2 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-sm font-semibold rounded-lg px-4 py-3 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-60"
            >
              {{ blocking() ? 'Blocking…' : 'Block ' + label() + ' too' }}
            </button>
          } @else if (kind() === 'member' && blockedNow()) {
            <p class="text-sm text-emerald-700 dark:text-emerald-400 mb-2 text-center" aria-live="polite">
              Blocked. Their content is hidden from you — undo anytime from your profile.
            </p>
          }
          @if (blockError(); as error) {
            <p role="alert" class="text-xs text-rose-600 dark:text-rose-400 mb-2 text-center">{{ error }}</p>
          }
          <button
            type="button"
            (click)="closed.emit()"
            class="w-full bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg px-4 py-3"
          >
            Done
          </button>
        } @else {
          <h3 class="text-lg font-bold text-indigo-600 dark:text-indigo-400 mb-1">Report {{ label() }}</h3>
          <!--
            Names only what the organiser can actually do about THIS kind of
            thing, and the history is why it is worded per kind rather than once.
            The first version said "who can remove content and members", and the
            content half was false for everything they had not written — there
            was no organiser moderation right in the schema at all. F-146 made it
            true for chat; F-275 made it true for photos, comments and ideas, so
            the claim is now true for every kind EXCEPT "member", where the
            remedy is removal rather than deletion.

            Note this comment may not use backticks: it lives inside the
            component's own template literal, and one terminates the string.

            The rule this file keeps relearning: the copy may only promise a
            capability that exists. It was corrected downward once, to stop
            over-claiming, and is corrected upward here — and both directions
            are pinned by specs, because a promise that drifts from the schema
            is the defect, in either direction.
          -->
          <p class="text-sm text-gray-600 dark:text-gray-400 mb-4">
            @if (kind() === 'member') {
              This goes to the trip's organiser, who can remove members from the trip.
            } @else {
              This goes to the trip's organiser, who can delete {{ label() }} or remove members.
            }
            Your name is not included.
          </p>

          <fieldset class="mb-4">
            <legend class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">
              What's wrong?
            </legend>
            @for (option of reasons; track option.value) {
              <label class="flex items-center gap-3 py-2 cursor-pointer">
                <input
                  type="radio"
                  name="reportReason"
                  [value]="option.value"
                  [(ngModel)]="reason"
                  class="h-4 w-4 text-indigo-600 focus:ring-indigo-500"
                />
                <span class="text-sm text-gray-700 dark:text-gray-200">{{ option.label }}</span>
              </label>
            }
          </fieldset>

          <label for="reportNote" class="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
            Anything to add? <span class="font-normal normal-case">(optional)</span>
          </label>
          <textarea
            id="reportNote"
            [(ngModel)]="note"
            name="reportNote"
            rows="3"
            maxlength="1000"
            class="w-full text-sm rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 mb-4"
          ></textarea>

          @if (reportService.error(); as message) {
            <p role="alert" class="text-sm text-rose-600 dark:text-rose-400 mb-3">{{ message }}</p>
          }

          <div class="flex gap-2">
            <button
              type="button"
              (click)="closed.emit()"
              class="flex-1 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 text-sm font-semibold rounded-lg px-4 py-3"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submit()"
              [disabled]="reportService.submitting()"
              class="flex-1 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-lg px-4 py-3 disabled:opacity-60"
            >
              {{ reportService.submitting() ? 'Sending…' : 'Send report' }}
            </button>
          </div>
        }
      </div>
    </div>
  `,
})
export class ReportSheetComponent {
  readonly experienceId = input.required<string>();
  readonly kind = input.required<ReportKind>();
  readonly targetId = input.required<string>();
  /** What the heading calls it — "this photo", "this message", a member's name. */
  readonly label = input.required<string>();

  readonly closed = output<void>();

  protected readonly reportService = inject(ReportService);
  private readonly blocks = inject(BlocksService);
  protected readonly reasons = REPORT_REASONS;
  protected reason: ReportReason = 'harassment';
  protected note = '';
  protected readonly sent = signal(false);

  protected readonly blocking = signal(false);
  protected readonly blockError = signal<string | null>(null);
  /** Live rather than latched, so an already-blocked member reads as done. */
  protected readonly blockedNow = computed(
    () => this.kind() === 'member' && this.blocks.blockedIds().has(this.targetId()),
  );

  protected async blockReported(): Promise<void> {
    this.blocking.set(true);
    this.blockError.set(null);
    try {
      await this.blocks.block(this.targetId());
    } catch (error) {
      this.blockError.set(describeWriteError(error, "Couldn't block that member. Try again."));
    } finally {
      this.blocking.set(false);
    }
  }

  protected async submit(): Promise<void> {
    const ok = await this.reportService.report({
      experienceId: this.experienceId(),
      kind: this.kind(),
      targetId: this.targetId(),
      reason: this.reason,
      note: this.note,
    });
    if (ok) {
      this.sent.set(true);
    }
  }
}
