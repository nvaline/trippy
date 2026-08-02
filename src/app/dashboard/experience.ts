export interface ExperienceMember {
  id: string;
  initials: string;
  color: string;
}

const MEMBER_COLOR_PALETTE = [
  'bg-indigo-500',
  'bg-emerald-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-sky-500',
  'bg-violet-500',
  'bg-teal-500',
  'bg-orange-500',
];

/** Deterministic per-user color so a member's avatar color stays stable across loads. */
export function colorForId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return MEMBER_COLOR_PALETTE[hash % MEMBER_COLOR_PALETTE.length];
}

/** display_name is often just an email (magic-link sign-in never collects a real name). */
export function initialsForName(displayName: string): string {
  return displayName.trim().slice(0, 2).toUpperCase() || '?';
}

export type Balance =
  | { status: 'owed'; amount: number }
  | { status: 'owes'; amount: number }
  | { status: 'settled' };

export interface Experience {
  id: string;
  name: string;
  location: string;
  dateRange: string;
  startDate: string;
  endDate: string;
  coverPhotoUrl: string;
  photoCount: number;
  members: ExperienceMember[];
  balance: Balance;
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

export interface ChatMessage {
  id: string;
  author: ExperienceMember | null; // null for system messages (e.g. "new event added"), not attached to any user
  text: string;
  createdAt: Date;
  itineraryItemId: string | null; // set on system messages that summarize an itinerary item, so it can be opened on click
  itineraryItemDeletedBy: ExperienceMember | null; // set once the referenced item is deleted; null if it still exists
  itineraryItemDeletedAt: Date | null;
}

export interface ItineraryAttendee {
  id: string; // itinerary_item_attendees.id — needed to target updates/deletes
  member: ExperienceMember;
  status: 'pending' | 'accepted';
}

export interface ItineraryItem {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  title: string;
  owner: ExperienceMember;
  private: boolean;
  attendees: ItineraryAttendee[];
  sourceIdeaId: string | null;
}

export interface Idea {
  id: string;
  text: string;
  suggestedBy: ExperienceMember;
  votes: string[];
}

