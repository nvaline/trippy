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

export function experienceDays(experience: Experience): string[] {
  const days: string[] = [];
  const cursor = new Date(experience.startDate + 'T00:00:00');
  const end = new Date(experience.endDate + 'T00:00:00');

  while (cursor.getTime() <= end.getTime()) {
    days.push(cursor.toISOString().slice(0, 10));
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
  const todayIso = new Date().toISOString().slice(0, 10);
  return experience.endDate >= todayIso;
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

export function addMinutesToTime(time: string, minutes: number): string {
  const total = (timeToMinutes(time) + minutes + 24 * 60) % (24 * 60);
  const hour = Math.floor(total / 60)
    .toString()
    .padStart(2, '0');
  const minute = (total % 60).toString().padStart(2, '0');
  return `${hour}:${minute}`;
}

export interface ChatMessage {
  id: string;
  author: ExperienceMember;
  text: string;
  createdAt: Date;
}

export interface ItineraryItem {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  title: string;
  owner: ExperienceMember;
  private: boolean;
  attendees: string[];
}

const SAMPLE_ITINERARY_TITLES = [
  'Breakfast together',
  'Explore downtown',
  'Group activity',
  'Dinner reservation',
  'Free time / rest',
  'Sunset walk',
];

const SAMPLE_ITINERARY_TIMES = ['08:00', '10:30', '13:00', '16:00', '19:00'];
const SAMPLE_ITINERARY_DURATIONS = [60, 120, 90, 90, 180, 60];

export function mockItinerary(experience: Experience): ItineraryItem[] {
  if (experience.members.length === 0) {
    return [];
  }

  const days = experienceDays(experience).slice(0, 6);

  return days.map((date, i) => {
    const owner = experience.members[i % experience.members.length];
    const isPrivate = i % 3 === 2;
    const attendees = [owner.id];

    if (!isPrivate && experience.members.length > 1) {
      const other = experience.members[(i + 1) % experience.members.length];
      if (other.id !== owner.id) {
        attendees.push(other.id);
      }
    }

    const startTime = SAMPLE_ITINERARY_TIMES[i % SAMPLE_ITINERARY_TIMES.length];
    const duration = SAMPLE_ITINERARY_DURATIONS[i % SAMPLE_ITINERARY_DURATIONS.length];

    return {
      id: `${experience.id}-itin-${i}`,
      date,
      startTime,
      endTime: addMinutesToTime(startTime, duration),
      title: SAMPLE_ITINERARY_TITLES[i % SAMPLE_ITINERARY_TITLES.length],
      owner,
      private: isPrivate,
      attendees,
    };
  });
}

export interface Idea {
  id: string;
  text: string;
  suggestedBy: ExperienceMember;
  votes: string[];
}

const SAMPLE_IDEAS = [
  'Try the local taco spot',
  'Sunset boat ride',
  'Board game night',
  'Group hike at sunrise',
  'Rent bikes for the day',
];

export function mockIdeas(experience: Experience): Idea[] {
  if (experience.members.length === 0) {
    return [];
  }

  const count = Math.min(experience.members.length + 1, SAMPLE_IDEAS.length);

  return Array.from({ length: count }, (_, i) => {
    const voterCount = Math.max(0, experience.members.length - i);
    return {
      id: `${experience.id}-idea-${i}`,
      text: SAMPLE_IDEAS[i],
      suggestedBy: experience.members[i % experience.members.length],
      votes: Array.from(
        { length: voterCount },
        (_, k) => experience.members[(i + k) % experience.members.length].id,
      ),
    };
  });
}

