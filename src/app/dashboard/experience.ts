export interface ExperienceMember {
  id: string;
  /**
   * The name to render wherever a person appears. Carried because the type
   * used to hold initials and color only: `display_name` was fetched by the
   * members SELECT and dropped in the very next `.map`, so every surface
   * inside an experience rendered humans as two-letter codes — two members
   * called "Dev 4" and "Dev 5" were both "DE", distinguishable only by avatar
   * color, including on the balance card (F-228).
   */
  displayName: string;
  initials: string;
  color: string;
  /**
   * Their role in this experience. `owner` is the only one reachable today —
   * nothing can promote anyone to `admin` (F-144), so the value is effectively
   * owner-or-member until a role-management RPC exists.
   *
   * Carried because the members sheet needs to mark the owner and to decide
   * who may be removed, and because it was already being fetched: the select
   * has always asked for `role` and the mapper discarded it.
   */
  role: MemberRole;
}

/** `experience_members.role` — check (owner, admin, member), default 'member'. */
export type MemberRole = 'owner' | 'admin' | 'member';

/**
 * The eight member hues, at `-700`.
 *
 * **One palette, because every surface that uses it puts white text on it.**
 * There were two until 2026-08-07: avatars at `-500` and a parallel `-700` set
 * for "surfaces that put text on the color rather than a two-letter initial"
 * (F-231). That distinction does not survive contact with WCAG — a two-letter
 * initial *is* text, and at 9–11px it is the smallest text in the app. Computed
 * from Tailwind 3.4's own values, white on the `-500` shades failed AA on all
 * eight: indigo 4.47, violet 4.23, rose 3.67, orange 2.80, sky 2.77, emerald
 * 2.54, teal 2.49, amber **2.15** (F-087). `-600` does not rescue it either —
 * amber only reaches 3.19. At `-700` all eight pass, amber worst at 5.02.
 *
 * The itinerary's member-filter dots were the one non-text use and inherited
 * the darker shade unharmed; they're gone as of the agenda/calendar redesign,
 * so every remaining use genuinely puts text on the color.
 *
 * Literal class names, never derived by string replacement: Tailwind's JIT only
 * emits classes it can find in the source, so a computed
 * `color.replace('-500', '-700')` yields names that exist nowhere and are never
 * generated. The styles would silently not apply.
 */
const MEMBER_COLOR_PALETTE = [
  'bg-indigo-700',
  'bg-emerald-700',
  'bg-amber-700',
  'bg-rose-700',
  'bg-sky-700',
  'bg-violet-700',
  'bg-teal-700',
  'bg-orange-700',
];

function paletteIndex(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash % MEMBER_COLOR_PALETTE.length;
}

/** Deterministic per-user color so a member's avatar color stays stable across loads. */
export function colorForId(id: string): string {
  return MEMBER_COLOR_PALETTE[paletteIndex(id)];
}

/**
 * Was the text-bearing variant of {@link colorForId}, back when avatars used a
 * lighter palette. Now an alias: there is one palette and it carries text
 * everywhere (F-087). Kept so the itinerary's event blocks keep reading as
 * "deliberately the text-safe colour" at the call site rather than looking like
 * they picked the avatar colour by accident.
 */
export const blockColorForId = colorForId;

/** Exported for the spec that measures the palette against WCAG AA. */
export const MEMBER_COLOR_PALETTES = { avatar: MEMBER_COLOR_PALETTE } as const;

/**
 * display_name may still be a raw email: signup has collected a name since
 * 2026-08-03, but accounts created before that never did, so initials can be
 * the first two characters of an address (F-124).
 */
export function initialsForName(displayName: string): string {
  return displayName.trim().slice(0, 2).toUpperCase() || '?';
}

/**
 * The presentable form of a `display_name`, for the surfaces that render it.
 *
 * `handle_new_user` defaults `display_name` to the raw email, so a share of
 * profiles are addresses (F-124 — measured at 2 of 5 on dev). Showing names
 * where only initials appeared before (F-228) would have turned that latent
 * defect into other members reading each other's email addresses, so an
 * email-shaped name renders as its local part: `ada@example.com` → `ada`.
 *
 * This narrows F-124's blast radius; it does not close it. The fix for F-124
 * is collecting a real name, which happens at signup, not here — and the
 * local part of an address is still not a name someone chose to show.
 */
export function presentableName(displayName: string): string {
  const trimmed = displayName.trim();
  if (!trimmed) {
    return 'Unknown user';
  }

  // Only when it looks like a whole address and nothing else. A display name
  // that merely contains an @ ("@ada", "Ada @ Work") is left alone: the point
  // is to avoid printing an address, not to reformat names.
  const match = /^([^\s@]+)@[^\s@]+\.[^\s@]+$/.exec(trimmed);
  return match ? match[1] : trimmed;
}

export interface Experience {
  id: string;
  name: string;
  location: string;
  dateRange: string;
  startDate: string;
  endDate: string;
  /**
   * A signed URL for the chosen cover photo, or null when nobody has chosen
   * one — in which case the UI draws a generated gradient (F-086).
   *
   * Null rather than a fallback URL, deliberately. This used to be a string
   * that was *always* populated, because an unset cover silently became a
   * stranger's photograph from picsum.photos. Making the empty case
   * representable is what let that placeholder be deleted rather than swapped
   * for a different one.
   *
   * Signed, so it expires (F-189) and is re-signed on the next load rather
   * than stored.
   */
  coverUrl: string | null;
  /**
   * The storage path behind `coverUrl`, kept so a re-sign does not need
   * another round trip to the database. Null when no cover is chosen.
   */
  coverPath: string | null;
  photoCount: number;
  members: ExperienceMember[];
  createdBy: string;
  latitude: number | null;
  longitude: number | null;
}

/**
 * Filters experiences by a free-text query against name and location.
 *
 * Case- and whitespace-insensitive; an empty or blank query returns everything
 * rather than nothing, so clearing the box restores the full list. Substring
 * matching rather than prefix, since "tahoe" should find "Family Tahoe 2026".
 */
/**
 * Whether this person may moderate the trip's content and roster (F-275).
 *
 * The single client-side mirror of `is_experience_admin()`, which gates the
 * DELETE policies on `media` and `ideas`, the organiser branch of
 * `delete_comment()`, `delete_chat_message()`'s creator check and
 * `remove_experience_member`. Written once because it is now consulted from
 * four surfaces, and an affordance that disagrees with the server is either a
 * button that errors or a capability nobody can find.
 *
 * **Against the role, not `createdBy`.** `admin` is unreachable today (F-144),
 * so in practice this asks "am I the owner" — but the server asks the same
 * question of the role, and F-243 established the two can diverge, since
 * account deletion has to move `created_by` and the `owner` role together
 * precisely so they do not. Reading the role means this stays correct if roles
 * ever become assignable, with no site to find and rewrite.
 */
export function isExperienceOrganiser(experience: Experience | undefined, userId: string | null): boolean {
  if (!experience || !userId) {
    return false;
  }
  const me = experience.members.find((member) => member.id === userId);
  return me?.role === 'owner' || me?.role === 'admin';
}

export function filterExperiences(experiences: Experience[], query: string): Experience[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return experiences;
  }

  return experiences.filter(
    (experience) =>
      experience.name.toLowerCase().includes(needle) || experience.location.toLowerCase().includes(needle),
  );
}

/**
 * A location for display on the dashboard's compact cards, with a trailing
 * "United States" dropped. `location-search.service.ts` builds the string as
 * comma-joined parts ("Austin, Texas, United States"), and most of this
 * dashboard's trips are domestic — spelling out the country on every row is
 * noise a domestic-only group never needed; an international trip still
 * names its own country untouched.
 */
export function locationForCard(location: string): string {
  if (location === 'United States') {
    return '';
  }
  return location.replace(/,\s*United States$/, '');
}

/** Ascending by start date — startDate is always an ISO 'YYYY-MM-DD' string, so a plain string compare is chronologically correct. */
export function sortByStartDate(experiences: Experience[]): Experience[] {
  return [...experiences].sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export function formatDateRange(startDate: string, endDate: string): string {
  const start = new Date(startDate + 'T00:00:00');
  const end = endDate ? new Date(endDate + 'T00:00:00') : null;

  const startLabel = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (!end || end.getTime() === start.getTime()) {
    return startLabel;
  }

  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
  const endLabel = sameMonth
    ? `${end.getDate()}`
    : end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  return `${startLabel} – ${endLabel}`;
}

/**
 * One line saying what the chosen dates MEAN: "5 days · Aug 2 – 8", or the
 * one-day hint when the end date is blank or equal to the start.
 *
 * Exists because the create and edit forms interpret a blank end date silently —
 * both submit `endDate || startDate`, so leaving the field empty creates a
 * one-day trip with nothing on screen saying so. This is that interpretation,
 * spoken before submit instead of discovered after.
 *
 * Returns null with no start date (nothing to describe yet) and for an
 * inverted range (the dateRangeValidator's error message owns that state — two
 * messages about the same fields would compete).
 *
 * The day arithmetic is the same UTC-day-number technique as
 * `calendar-months.ts`'s daysBetween, re-derived rather than imported because
 * that module imports from this one and the cycle is not worth three lines.
 */
export function describeTripLength(startDate: string, endDate: string): string | null {
  if (!startDate) {
    return null;
  }

  if (!endDate || endDate === startDate) {
    return `One-day trip · ${formatDateRange(startDate, startDate)} — add an end date if it's longer.`;
  }

  if (endDate < startDate) {
    return null;
  }

  const dayNumber = (iso: string): number => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86_400_000;
  };
  const days = dayNumber(endDate) - dayNumber(startDate) + 1;

  return `${days} days · ${formatDateRange(startDate, endDate)}`;
}

/**
 * Formats a Date as 'YYYY-MM-DD' using its *local* calendar fields.
 *
 * Deliberately not toISOString(): every date in this app is a wall-calendar
 * date (Postgres `date` columns, 'YYYY-MM-DD' strings parsed as local midnight
 * by the helpers above), and toISOString() converts to UTC first — which lands
 * on the previous day for any UTC+ zone and produces day keys that no longer
 * match the item_date values they're compared against.
 */
export function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Today as a 'YYYY-MM-DD' wall-calendar date in the user's own timezone. */
export function todayLocalIsoDate(): string {
  return toLocalIsoDate(new Date());
}

export function experienceDays(experience: Experience): string[] {
  const days: string[] = [];
  const cursor = new Date(experience.startDate + 'T00:00:00');
  const end = new Date(experience.endDate + 'T00:00:00');

  while (cursor.getTime() <= end.getTime()) {
    days.push(toLocalIsoDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }

  return days;
}

export function formatDayHeader(date: string): string {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** "Today", "Yesterday", or "Mon, Aug 3" — the same shape the itinerary uses. */
export function dayLabel(isoDate: string, today = todayLocalIsoDate()): string {
  if (isoDate === today) {
    return 'Today';
  }

  const yesterday = new Date(today + 'T00:00:00');
  yesterday.setDate(yesterday.getDate() - 1);
  if (isoDate === toLocalIsoDate(yesterday)) {
    return 'Yesterday';
  }

  return new Date(isoDate + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function formatMonthYear(date: string): string {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/** An experience counts as "upcoming" until its last day has fully passed, so a trip currently in progress still shows. */
export function isUpcoming(experience: Experience): boolean {
  return experience.endDate >= todayLocalIsoDate();
}

/** The inverse of isUpcoming — a trip counts as completed once its last day has fully passed. */
export function isCompleted(experience: Experience): boolean {
  return !isUpcoming(experience);
}

export function formatTime(time: string): string {
  return new Date(`2000-01-01T${time}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function timeToMinutes(time: string): number {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

function minutesToTime(total: number): string {
  const hour = Math.floor(total / 60)
    .toString()
    .padStart(2, '0');
  const minute = (total % 60).toString().padStart(2, '0');
  return `${hour}:${minute}`;
}

const LAST_MINUTE_OF_DAY = 23 * 60 + 59;

/**
 * The end time to use when an event is created without one.
 *
 * Clamps to 23:59 rather than reusing addMinutesToTime, which wraps past
 * midnight: a 23:30 start would produce 00:30, and itinerary_items'
 * `check (end_time > start_time)` then rejects the insert with an error the
 * user can't act on. Events that genuinely cross midnight need a schema change
 * (an end date, not just an end time) and aren't expressible today.
 */
export function defaultEndTime(startTime: string, durationMinutes: number): string {
  return minutesToTime(Math.min(timeToMinutes(startTime) + durationMinutes, LAST_MINUTE_OF_DAY));
}

// The next four interfaces carry raw user IDS, never resolved members
// (F-293/F-294). A member resolved at map time freezes whatever the roster
// held at that instant — "Unknown user" forever if the fetch won the race —
// so rows hold the id and the template resolves through the context, which
// re-evaluates when the roster lands. ShoppingStore always did this;
// ExpensesStore learned it in F-293; these four caught up in F-294.
export interface ChatMessage {
  id: string;
  authorId: string | null; // null for system messages (e.g. "new event added"), not attached to any user
  // null once deleted (F-146). The database guarantees this means exactly
  // "deleted" — chat_messages_body_present_unless_deleted — so the thread
  // renders its tombstone off this one field rather than two that could
  // disagree.
  text: string | null;
  createdAt: Date;
  // Who removed it, which is NOT always the author: the trip's creator may
  // remove a member's message, which is what gives F-271's report flow a remedy.
  deletedById: string | null;
  deletedAt: Date | null;
  itineraryItemId: string | null; // set on system messages that summarize an itinerary item, so it can be opened on click
  itineraryItemDeletedById: string | null; // set once the referenced item is deleted; null if it still exists
  itineraryItemDeletedAt: Date | null;
  // Set on the travel trigger's system lines ("X's flight was added…"), so the
  // thread can render them as travel cards (PR B). No tombstone columns beside
  // it: a plan that is gone (or unshared) simply stops resolving, and the row
  // falls back to its own text.
  travelPlanId: string | null;
}

export interface ItineraryAttendee {
  id: string; // itinerary_item_attendees.id — needed to target updates/deletes
  memberId: string;
  status: 'pending' | 'accepted';
}

export interface ItineraryItem {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  title: string;
  ownerId: string;
  private: boolean;
  attendees: ItineraryAttendee[];
  sourceIdeaId: string | null;
}

export interface Idea {
  id: string;
  text: string;
  suggestedById: string;
  votes: string[];
}

