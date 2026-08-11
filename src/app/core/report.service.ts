import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';

/**
 * Filing a report on content or a person (F-271).
 *
 * The five things a member can report. `member` is a person rather than a row,
 * which is why the server's `report_target_belongs_to()` looks that one up in
 * `experience_members` and the other four in their own tables.
 */
export const REPORT_KINDS = ['media', 'comment', 'message', 'idea', 'member'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/**
 * Why. Kept short and closed rather than free text, because a picker produces
 * something an operator can count and a text box produces prose nobody reads.
 * `note` is there for the case the list does not cover.
 */
export const REPORT_REASONS = [
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'sexual', label: 'Sexual or explicit content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

@Injectable({ providedIn: 'root' })
export class ReportService {
  private readonly supabase = inject(SupabaseService);

  readonly submitting = signal(false);
  readonly error = signal<string | null>(null);

  /**
   * Files a report. Resolves true when it landed.
   *
   * There is no read-back and there cannot be: the table carries no select
   * privilege for clients, deliberately, since a report names another member
   * and a readable table would enumerate who has been complained about. So the
   * insert's own success is the only confirmation available — which is why the
   * caller must not claim more than "this was recorded".
   */
  async report(input: {
    experienceId: string;
    kind: ReportKind;
    targetId: string;
    reason: ReportReason;
    note?: string;
  }): Promise<boolean> {
    this.submitting.set(true);
    this.error.set(null);

    const note = input.note?.trim();
    const { error } = await this.supabase.client.from('content_reports').insert({
      experience_id: input.experienceId,
      target_kind: input.kind,
      target_id: input.targetId,
      reason: input.reason,
      note: note ? note : null,
    });

    this.submitting.set(false);

    if (error) {
      // The server refuses a target that is not in this experience, which from
      // the client is indistinguishable from the row having been deleted while
      // the sheet was open — the likelier of the two by far. Say the recoverable
      // thing rather than implying the member did something wrong.
      this.error.set("Couldn't send that report. The item may have been deleted — try reloading.");
      return false;
    }

    return true;
  }
}
