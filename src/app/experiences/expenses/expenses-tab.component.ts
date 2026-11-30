import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ExperienceMember, formatDayHeader, todayLocalIsoDate } from '../../dashboard/experience';
import { ExperienceContext } from '../shell/experience-context';
import {
  SettlePair,
  Share,
  ShareValidation,
  SplitMethod,
  formatCents,
  sharesFromAmounts,
  sharesFromPercentages,
  splitEvenly,
  toCents,
} from './expense-math';
import { Expense, ExpensesStore } from './expenses.store';
import { PaymentLink, normalizeZelleContact, paymentLinks, paymentNote } from './payment-links';
import { ModalDirective } from '../../shared/modal.directive';
import { ReceiptScanService } from '../../core/receipt-scan.service';
import { DemoService } from '../../core/demo.service';
import { DEMO_REFUSAL } from '../../core/demo-requests';

@Component({
  selector: 'app-expenses-tab',
  templateUrl: './expenses-tab.component.html',
  imports: [FormsModule, ModalDirective, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpensesTabComponent {
  protected readonly expenses = inject(ExpensesStore);
  protected readonly context = inject(ExperienceContext);

  protected readonly formatCents = formatCents;
  protected readonly dayHeader = formatDayHeader;
  protected readonly splitMethods: readonly SplitMethod[] = ['even', 'amount', 'percentage'];

  protected readonly adding = signal(false);
  protected readonly confirmingDeleteId = signal<string | null>(null);

  // ---- design 1f: person-first layout state --------------------------------

  /** History pill: false = expenses with anything unsettled, true = fully settled. */
  protected readonly showHistory = signal(false);
  /** The one expense whose split detail is expanded in place, or null. */
  protected readonly expandedExpenseId = signal<string | null>(null);

  protected toggleHistory(): void {
    this.showHistory.update((on) => !on);
    // The other list is a different set of rows; an expansion carried across
    // would point at a row that is no longer on screen.
    this.expandedExpenseId.set(null);
  }

  protected toggleExpanded(expenseId: string): void {
    this.expandedExpenseId.update((current) => (current === expenseId ? null : expenseId));
  }

  /** The card's context line: the one expense it covers, or how many it aggregates. */
  protected pairContext(pair: SettlePair): string {
    return pair.descriptions.length === 1 ? pair.descriptions[0] : `${pair.descriptions.length} expenses`;
  }

  /** True while any split behind the card has a mark-paid in flight. */
  protected pairSettling(pair: SettlePair): boolean {
    const settling = this.expenses.settling();
    return pair.splitIds.some((id) => settling.has(id));
  }

  protected markPairPaid(pair: SettlePair): void {
    void this.expenses.markSplitsPaid(pair.splitIds);
  }

  /**
   * Design 3a splits the settle pairs into two sections instead of one mixed
   * stack, so the direction lives in a heading rather than on every card. The
   * old headline sub-line ("You owe 2 people · pay below to settle") retired
   * with that: the sections themselves now say it, and saying it twice above
   * them is F-240's shape.
   */
  protected readonly iOwePairs = computed(() => this.expenses.settlePairs().filter((p) => p.direction === 'iOwe'));
  protected readonly owesMePairs = computed(() => this.expenses.settlePairs().filter((p) => p.direction === 'owesMe'));

  /**
   * Whether the settled-up line under the headline may render. Pairs, not the
   * balance: a $0.00 net with debts running both ways is NOT settled, and the
   * claim is the exact sentence a user would act on by not paying (F-218's
   * cousin — the guard the old sub-line used to carry).
   */
  protected readonly nothingOutstanding = computed(() => this.expenses.settlePairs().length === 0);

  /** Per-expense "X of Y settled" for the compact rows; null when the expense has no non-payer shares. */
  protected shareProgress(expense: Expense): { settled: number; total: number } | null {
    const shares = expense.splits.filter((split) => split.memberId !== expense.paidById);
    if (shares.length === 0) {
      return null;
    }
    return { settled: shares.filter((split) => split.isPaid).length, total: shares.length };
  }

  // ---- leaving for a payment app -------------------------------------------
  //
  // Every payment link hands the user to software trippy does not run. That is
  // the deliberate MVP position (no funds, no credentials, no payment API —
  // see payment-links.ts), but from inside the app a tap that silently throws
  // you into Venmo is indistinguishable from trippy taking your money. So the
  // handover is stated before it happens, once per tap.

  /** The link awaiting confirmation, or null when nothing is pending. */
  protected readonly leavingFor = signal<PaymentLink | null>(null);

  /**
   * Intercepts the anchor rather than replacing it with a button: the `href`
   * stays real, so the link is still copyable, still openable in a new tab by
   * anyone who wants to, and still works if this handler never runs.
   */
  protected confirmLeaving(event: Event, link: PaymentLink): void {
    event.preventDefault();
    this.leavingFor.set(link);
  }

  protected cancelLeaving(): void {
    this.leavingFor.set(null);
  }

  protected proceedToProvider(): void {
    const link = this.leavingFor();
    if (!link) {
      return;
    }
    this.leavingFor.set(null);
    // Same target and relationship the anchor carried. Opening from the
    // confirm click keeps this inside the user's gesture, so it is not treated
    // as an unsolicited popup.
    window.open(link.url, '_blank', 'noopener,noreferrer');
  }

  // ---- the Pay button (design 3a) -----------------------------------------
  //
  // One button per You-owe row, where 1f spread every provider pill inline.
  // The routing keeps the tap count honest:
  //
  //   one deep-linkable handle  → the existing "Leaving trippy" confirm,
  //                               directly — the same two taps as 1f
  //   only Zelle                → the existing contact-reveal panel, directly
  //   several options           → ONE sheet doing both jobs: it carries the
  //                               handover copy AND the provider choice, so it
  //                               never becomes chooser-then-confirm
  //
  // The stated-handover guarantee (the payment-links entry in ACCEPTED.md:
  // nothing throws the user into another app silently) holds on every path.

  /** The pair whose multi-option chooser sheet is open, or null. */
  protected readonly payingPair = signal<SettlePair | null>(null);

  protected openPay(pair: SettlePair): void {
    const links = this.payLinks(pair.counterpartyId, pair.totalCents, this.pairContext(pair));
    const zelle = this.zelleContact(pair.counterpartyId);

    if (links.length === 1 && !zelle) {
      this.leavingFor.set(links[0]);
      return;
    }
    if (links.length === 0 && zelle) {
      this.showZelle(pair.counterpartyId, pair.totalCents);
      return;
    }
    this.payingPair.set(pair);
  }

  protected closePayChooser(): void {
    this.payingPair.set(null);
  }

  /** A provider picked inside the chooser: the sheet WAS the confirm, so open directly. */
  protected payWith(link: PaymentLink): void {
    this.payingPair.set(null);
    // Inside the user's gesture, same as proceedToProvider.
    window.open(link.url, '_blank', 'noopener,noreferrer');
  }

  protected payWithZelle(): void {
    const pair = this.payingPair();
    if (!pair) {
      return;
    }
    this.payingPair.set(null);
    this.showZelle(pair.counterpartyId, pair.totalCents);
  }

  /** True once the handle lookup answered and this person has NO way to be paid. */
  protected hasNoPayOptions(pair: SettlePair): boolean {
    return (
      this.handlesKnown(pair.counterpartyId) &&
      this.payLinks(pair.counterpartyId, pair.totalCents, this.pairContext(pair)).length === 0 &&
      !this.zelleContact(pair.counterpartyId)
    );
  }

  constructor() {

    // This component is constructed per navigation; ExpensesStore is not, so
    // this is what makes switching tabs re-read the money (F-113).
    this.expenses.refresh();

    // Fetch payment handles for whoever is on either side of an unsettled
    // share, once there is one. Reads the pairs so it re-runs when settling
    // changes who is involved; loadHandles skips ids it already has.
    effect(() => {
      const pairs = this.expenses.settlePairs();
      const mine = this.expenses.myUserId();
      const anyOwesMe = pairs.some((pair) => pair.direction === 'owesMe');
      const counterparties = [
        ...pairs.map((pair) => pair.counterpartyId),
        // My own, but only when someone owes me: that is the one case where
        // whether *I* have published a handle matters, and it is what lets
        // `myHandlesMissing` answer at all. payment_handles_for() always
        // returns the caller's own row.
        ...(anyOwesMe && mine ? [mine] : []),
      ];
      if (counterparties.length > 0) {
        void this.expenses.loadHandles(counterparties);
      }
    });
  }

  /** Deep links for paying a share I owe, or requesting one owed to me. */
  protected payLinks(payeeId: string, amountCents: number, description: string): PaymentLink[] {
    return this.linksFor(payeeId, amountCents, description, 'pay');
  }

  protected requestLinks(debtorId: string, amountCents: number, description: string): PaymentLink[] {
    return this.linksFor(debtorId, amountCents, description, 'request');
  }

  private linksFor(
    userId: string,
    amountCents: number,
    description: string,
    intent: 'pay' | 'request',
  ): PaymentLink[] {
    const handles = this.expenses.handles()[userId];
    if (!handles) {
      return [];
    }
    return paymentLinks(
      handles,
      amountCents,
      paymentNote(this.context.experience?.name ?? 'trippy', description),
      intent,
    );
  }

  /** True once we've looked and found nothing, so "no handles yet" isn't shown while loading. */
  protected handlesKnown(userId: string): boolean {
    return userId in this.expenses.handles();
  }

  // ---- Zelle -----------------------------------------------------------------
  //
  // Zelle carries no deep link — `zelle://` cannot encode a recipient or an
  // amount — so it is the one payment option the payer finishes by hand: copy
  // the contact, open your banking app, send it there.
  //
  // The contact is an email address or a mobile number, which is real personal
  // information rather than a pseudonym like the other three. So it is NOT
  // printed into the settle-up list: it renders only after a deliberate tap,
  // and `zelleFor` holding null is what keeps it out of the DOM entirely.

  protected readonly zelleFor = signal<{ name: string; contact: string; amountCents: number } | null>(null);
  protected readonly zelleCopied = signal(false);
  protected readonly zelleCopyFailed = signal(false);

  /** The payee's Zelle contact, or null — decides whether the chip renders at all. */
  protected zelleContact(userId: string): string | null {
    return normalizeZelleContact(this.expenses.handles()[userId]?.zelle);
  }

  protected showZelle(userId: string, amountCents: number): void {
    const contact = this.zelleContact(userId);
    if (!contact) {
      return;
    }
    this.zelleCopied.set(false);
    this.zelleCopyFailed.set(false);
    this.zelleFor.set({ name: this.context.resolveAuthor(userId).displayName, contact, amountCents });
  }

  protected hideZelle(): void {
    this.zelleFor.set(null);
  }

  protected async copyZelleContact(): Promise<void> {
    const pending = this.zelleFor();
    if (!pending) {
      return;
    }
    // Guarded, unlike the invite-link copy this is modelled on: writeText
    // rejects in an insecure context or when permission is refused, and an
    // unhandled rejection would leave the button silently reading "Copy".
    try {
      await navigator.clipboard.writeText(pending.contact);
      this.zelleCopied.set(true);
    } catch {
      this.zelleCopyFailed.set(true);
    }
  }

  // Signals rather than plain ngModel fields because previewShares below is a
  // computed over them — the live split preview has to recalculate as the
  // amount and the participant set change.
  protected readonly description = signal('');
  protected readonly amount = signal<number | null>(null);
  protected readonly date = signal(todayLocalIsoDate());

  // AI receipt scanning. A suggestion that pre-fills the fields above; it fails
  // open to manual entry, never blocking the form.
  private readonly receiptScan = inject(ReceiptScanService);
  private readonly demo = inject(DemoService);
  protected readonly scanning = signal(false);
  protected readonly scanError = signal<string | null>(null);

  protected async onReceiptSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // Clear the value so re-picking the SAME file fires change again.
    input.value = '';
    if (!file) {
      return;
    }
    // Demo mode: a paid call, refused here before the image is even read.
    // The interceptor and the meter both refuse it too; this is the sentence.
    if (this.demo.isDemo()) {
      this.scanError.set(DEMO_REFUSAL);
      return;
    }

    this.scanError.set(null);
    this.scanning.set(true);
    const draft = await this.receiptScan.scan(file);
    this.scanning.set(false);

    if (draft === 'unavailable') {
      this.scanError.set('Receipt scanning is switched off — enter the details manually.');
      return;
    }
    if (!draft) {
      this.scanError.set("Couldn't read that receipt — enter the details manually.");
      return;
    }
    // Only fill what the scan actually found; a null field leaves the user's
    // current value untouched.
    if (draft.description) {
      this.description.set(draft.description);
    }
    if (draft.amountCents !== null) {
      this.amount.set(draft.amountCents / 100);
    }
    if (draft.date) {
      this.date.set(draft.date);
    }
  }
  protected readonly splitMethod = signal<SplitMethod>('even');
  protected readonly participantIds = signal<ReadonlySet<string>>(new Set());
  /** Per-participant entry for the amount and percentage methods, keyed by member id. */
  protected readonly customValues = signal<Readonly<Record<string, number | null>>>({});
  protected readonly formError = signal<string | null>(null);

  protected readonly members = computed(() => this.context.experience?.members ?? []);

  protected readonly participants = computed(() => {
    const chosen = this.participantIds();
    return this.members().filter((member) => chosen.has(member.id));
  });

  protected isParticipant(memberId: string): boolean {
    return this.participantIds().has(memberId);
  }

  protected toggleParticipant(memberId: string): void {
    this.participantIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(memberId)) {
        next.delete(memberId);
      } else {
        next.add(memberId);
      }
      return next;
    });
    this.formError.set(null);
  }

  protected customValue(memberId: string): number | null {
    return this.customValues()[memberId] ?? null;
  }

  protected setCustomValue(memberId: string, value: number | null): void {
    this.customValues.update((values) => ({ ...values, [memberId]: value }));
    this.formError.set(null);
  }

  protected openAdd(): void {
    this.description.set('');
    this.amount.set(null);
    this.date.set(todayLocalIsoDate());
    this.splitMethod.set('even');
    // Everyone in by default — the common case is a cost the whole group shares.
    this.participantIds.set(new Set(this.members().map((member) => member.id)));
    this.customValues.set({});
    this.formError.set(null);
    this.expenses.error.set(null);
    this.discarding.set(false);
    this.adding.set(true);
  }

  /**
   * Asks before throwing away a half-entered expense.
   *
   * An in-sheet step rather than a second modal over the first: nesting
   * dialogs is what the two-step delete confirms already avoid, and appModal
   * marks its host `aria-modal`, so two of them would tell a screen reader the
   * page is inert twice over.
   *
   * Every dismissal route lands here — the ✕, the backdrop and Escape all call
   * it — so the guard cannot be walked around by choosing a different one.
   */
  protected closeAdd(): void {
    if (this.dirty()) {
      this.discarding.set(true);
      return;
    }
    this.adding.set(false);
  }

  /**
   * The live preview under the split controls, and the same computation used on
   * submit — so what the user is shown is exactly what gets sent.
   */
  protected readonly preview = computed<ShareValidation>(() => {
    const totalCents = toCents(this.amount() ?? 0);
    const chosen = this.participants();

    // Nothing entered yet isn't an error, it's just nothing to preview.
    if (totalCents <= 0 || chosen.length === 0) {
      return { shares: [], error: null };
    }

    switch (this.splitMethod()) {
      case 'even':
        return { shares: splitEvenly(totalCents, chosen.map((member) => member.id)), error: null };
      case 'amount':
        return sharesFromAmounts(
          totalCents,
          chosen.map((member) => ({ userId: member.id, amountCents: toCents(this.customValue(member.id) ?? 0) })),
        );
      case 'percentage':
        return sharesFromPercentages(
          totalCents,
          chosen.map((member) => ({ userId: member.id, percent: this.customValue(member.id) ?? 0 })),
        );
    }
  });

  protected shareFor(memberId: string): number | null {
    const share = this.preview().shares.find((entry) => entry.userId === memberId);
    return share ? share.amountCents : null;
  }

  // ---- the sheet's summary line and commit gate (design 1g) ----------------

  /** "SPLIT BETWEEN · 4 of 6" — included over roster size. */
  protected readonly includedCount = computed(() => this.participantIds().size);

  /**
   * The one line between the member list and the button, always present.
   *
   * It carries more than the handoff asked for, and deliberately: the handoff's
   * version only covered share math, but the button is **disabled** until the
   * form is valid, and a disabled button beside a line that does not mention
   * the actual blocker is a dead end (F-106). So a missing description or
   * amount speaks here too.
   *
   * `todo` is not `error`. Nothing is wrong with a form nobody has filled in
   * yet, and painting it rose the moment the sheet opens is the shouting F-240
   * is about — that tone is reserved for shares that genuinely disagree with
   * the total.
   */
  protected readonly commitProblem = computed<{ text: string; tone: 'ok' | 'todo' | 'error' }>(() => {
    if (toCents(this.amount() ?? 0) <= 0) {
      return { text: 'Enter an amount to get started.', tone: 'todo' };
    }
    if (!this.description().trim()) {
      return { text: 'Add a description.', tone: 'todo' };
    }
    if (this.participants().length === 0) {
      return { text: 'Choose at least one person to split with.', tone: 'todo' };
    }
    const { error } = this.preview();
    if (error) {
      // The math module's own wording, which names the gap AND its direction
      // ("$20.00 short of the total"). The handoff proposed a terser "«$Δ» left
      // to assign"; this is strictly more informative and already spec-covered,
      // so it stays — nothing about the math or its messages drifts here.
      return { text: error, tone: 'error' };
    }
    return { text: 'Shares add up to the full amount.', tone: 'ok' };
  });

  protected readonly canCommit = computed(() => this.commitProblem().tone === 'ok');

  /** The commit button summarises what it will do: "Add expense · $312.00". */
  protected readonly commitLabel = computed(() => {
    const cents = toCents(this.amount() ?? 0);
    return cents > 0 ? `Add expense · ${formatCents(cents)}` : 'Add expense';
  });

  /**
   * Whether anything has been entered worth losing. Compared against what
   * `openAdd()` seeds rather than against emptiness — everyone starts included,
   * so a narrowed list is itself a choice somebody made.
   */
  protected readonly dirty = computed(() => {
    if (this.description().trim() || (this.amount() ?? 0) > 0) {
      return true;
    }
    if (this.date() !== todayLocalIsoDate()) {
      return true;
    }
    if (Object.values(this.customValues()).some((value) => value !== null && value !== undefined)) {
      return true;
    }
    return this.participantIds().size !== this.members().length;
  });

  /** Shown in place of the form when a dirty sheet is dismissed. */
  protected readonly discarding = signal(false);

  protected keepEditing(): void {
    this.discarding.set(false);
  }

  protected discardAndClose(): void {
    this.discarding.set(false);
    this.adding.set(false);
  }

  async submit(): Promise<void> {
    const description = this.description().trim();
    const totalCents = toCents(this.amount() ?? 0);

    if (!description) {
      this.formError.set('Give the expense a description.');
      return;
    }
    if (totalCents <= 0) {
      this.formError.set('Enter an amount greater than zero.');
      return;
    }
    // The column is numeric(10,2); anything bigger overflows at the database.
    if (totalCents > 9_999_999_999) {
      this.formError.set('Amounts can be at most $99,999,999.99.');
      return;
    }
    if (this.participants().length === 0) {
      this.formError.set('Choose at least one person to split with.');
      return;
    }

    const { shares, error } = this.preview();
    if (error) {
      this.formError.set(error);
      return;
    }

    this.formError.set(null);
    const added = await this.expenses.addExpense({
      description,
      amountCents: totalCents,
      date: this.date() || todayLocalIsoDate(),
      splitMethod: this.splitMethod(),
      shares: shares as Share[],
    });

    if (added) {
      this.adding.set(false);
    }
  }

  /**
   * The expense whose pre-confirm re-read is in flight — drives the pressed
   * Delete button's disabled "Checking…" state for the one round trip it takes.
   */
  protected readonly checkingDeleteId = signal<string | null>(null);

  /**
   * Re-read, THEN reveal the confirm (F-290).
   *
   * settledWarning() below is computed from the store's rows, and both delete
   * and mark_split_paid are payer-only — so "the other actor" is this same
   * user on their phone, and a share settled there minutes ago is invisible
   * here until something re-reads. The confirm used to render straight off the
   * snapshot: "Confirm delete", no warning, and the only record that a debt
   * was repaid went with it. ACCEPTED.md accepts that loss only when it is not
   * silent.
   *
   * Reveal AFTER the read, not before: opening instantly and correcting when
   * the load lands would flash the unwarned confirm exactly long enough for a
   * decisive user to press it — the bug with extra steps. load() rather than
   * refresh(), because the gate would swallow a re-read inside its 2s window,
   * and this is the one moment staleness costs money.
   *
   * Fails open on a failed load, deliberately: the rows we hold are the
   * status quo ante, and blocking deletion on a network blip would be the
   * worse bug. The residual — a stale warning when the re-read itself fails —
   * is recorded in the ledger row.
   */
  protected async openDeleteConfirm(id: string): Promise<void> {
    if (this.checkingDeleteId()) {
      return;
    }

    this.checkingDeleteId.set(id);
    try {
      await this.expenses.load();
    } finally {
      this.checkingDeleteId.set(null);
    }

    this.confirmingDeleteId.set(id);
  }

  protected async deleteExpense(id: string): Promise<void> {
    await this.expenses.deleteExpense(id);
    this.confirmingDeleteId.set(null);
  }

  /**
   * What deleting this expense would destroy beyond the expense itself — the
   * settled splits, whose `is_paid` is the only record anywhere that a debt
   * was repaid (F-220).
   *
   * Splits cascade with the delete, and `ACCEPTED.md`'s delete-and-re-add
   * entry accepts that as the edit path — but its own Scope line refuses the
   * *silent* version: the debtor has no copy, no history and no notification,
   * so a payer deleting a settled expense erases the proof of repayment from
   * the one place it exists. The confirm affordance read "Confirm delete"
   * regardless. This is the sentence it was missing.
   */
  protected settledWarning(expense: Expense): string | null {
    const settled = expense.splits.filter((split) => split.isPaid && !this.isMeId(split.memberId));
    if (settled.length === 0) {
      return null;
    }

    const total = formatCents(settled.reduce((sum, split) => sum + split.amountCents, 0));
    const names = settled.map((split) => this.context.resolveAuthor(split.memberId).displayName);
    const who =
      names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

    return `${who} already settled ${total} of this expense. Deleting it erases the record of that payment — nothing will show it was paid.`;
  }

  protected isMe(member: ExperienceMember): boolean {
    return this.context.isMe(member);
  }

  /** The same question against a raw id, which is what rows carry since F-293. */
  protected isMeId(userId: string): boolean {
    return this.context.isMe({ id: userId });
  }

  /** True when the current user paid, which is who can settle a share. */
  protected iPaid(expense: Expense): boolean {
    return this.isMeId(expense.paidById);
  }

  protected splitMethodLabel(method: SplitMethod): string {
    switch (method) {
      case 'even':
        return 'Split evenly';
      case 'amount':
        return 'Split by amount';
      case 'percentage':
        return 'Split by percentage';
    }
  }
}
