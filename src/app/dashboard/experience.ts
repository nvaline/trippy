export const CURRENT_USER_INITIALS = 'NV';

export function isMe(member: { initials: string }): boolean {
  return member.initials === CURRENT_USER_INITIALS;
}

export interface ExperienceMember {
  initials: string;
  color: string;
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

export function mockPhotoThumbnails(experience: Experience, max = 9): string[] {
  const count = Math.min(experience.photoCount, max);
  return Array.from({ length: count }, (_, i) => `https://picsum.photos/seed/${experience.id}-${i}/400/400`);
}

export interface ChatMessage {
  id: string;
  author: ExperienceMember;
  text: string;
  createdAt: Date;
}

const SAMPLE_CHAT_LINES = [
  "Can't wait for this one!",
  "Count me in 🙌",
  "I'll bring the extra chairs.",
  'Anyone have a packing list already?',
  "Just booked my flight, see y'all there!",
];

export function mockChatMessages(experience: Experience): ChatMessage[] {
  if (experience.members.length === 0) {
    return [];
  }

  const lineCount = Math.min(experience.members.length + 1, SAMPLE_CHAT_LINES.length);
  const now = Date.now();

  return Array.from({ length: lineCount }, (_, i) => ({
    id: `${experience.id}-msg-${i}`,
    author: experience.members[i % experience.members.length],
    text: SAMPLE_CHAT_LINES[i],
    createdAt: new Date(now - (lineCount - i) * 1000 * 60 * 45),
  }));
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
  const days = experienceDays(experience).slice(0, 6);

  return days.map((date, i) => {
    const owner = experience.members[i % experience.members.length];
    const isPrivate = i % 3 === 2;
    const attendees = [owner.initials];

    if (!isPrivate && experience.members.length > 1) {
      const other = experience.members[(i + 1) % experience.members.length];
      if (other.initials !== owner.initials) {
        attendees.push(other.initials);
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
        (_, k) => experience.members[(i + k) % experience.members.length].initials,
      ),
    };
  });
}

export const MOCK_EXPERIENCES: Experience[] = [
  {
    id: 'tahoe-2026',
    name: 'Tahoe Trip 2026',
    location: 'Lake Tahoe, CA',
    dateRange: 'Jun 12 – 15',
    startDate: '2026-06-12',
    endDate: '2026-06-15',
    coverPhotoUrl: 'https://picsum.photos/seed/tahoe-trip/600/450',
    photoCount: 128,
    members: [
      { initials: 'NV', color: 'bg-indigo-500' },
      { initials: 'JM', color: 'bg-emerald-500' },
      { initials: 'AK', color: 'bg-amber-500' },
      { initials: 'RS', color: 'bg-rose-500' },
    ],
    balance: { status: 'owed', amount: 42 },
  },
  {
    id: 'sarahs-wedding',
    name: "Sarah's Wedding",
    location: 'Austin, TX',
    dateRange: 'Jul 4',
    startDate: '2026-07-04',
    endDate: '2026-07-04',
    coverPhotoUrl: 'https://picsum.photos/seed/sarahs-wedding/600/450',
    photoCount: 342,
    members: [
      { initials: 'SP', color: 'bg-rose-500' },
      { initials: 'DL', color: 'bg-sky-500' },
      { initials: 'NV', color: 'bg-indigo-500' },
    ],
    balance: { status: 'settled' },
  },
  {
    id: 'coachella-weekend',
    name: 'Coachella Weekend',
    location: 'Indio, CA',
    dateRange: 'Apr 10 – 12',
    startDate: '2026-04-10',
    endDate: '2026-04-12',
    coverPhotoUrl: 'https://picsum.photos/seed/coachella-weekend/600/450',
    photoCount: 76,
    members: [
      { initials: 'NV', color: 'bg-indigo-500' },
      { initials: 'TB', color: 'bg-amber-500' },
    ],
    balance: { status: 'owes', amount: 18 },
  },
  {
    id: 'europe-backpacking',
    name: 'Europe Backpacking',
    location: 'Multiple cities',
    dateRange: 'Sep 2 – 21',
    startDate: '2025-09-02',
    endDate: '2025-09-21',
    coverPhotoUrl: 'https://picsum.photos/seed/europe-backpacking/600/450',
    photoCount: 891,
    members: [
      { initials: 'NV', color: 'bg-indigo-500' },
      { initials: 'JM', color: 'bg-emerald-500' },
    ],
    balance: { status: 'owed', amount: 215 },
  },
  {
    id: 'friendsgiving-2025',
    name: 'Friendsgiving 2025',
    location: "Nick's Place",
    dateRange: 'Nov 27',
    startDate: '2025-11-27',
    endDate: '2025-11-27',
    coverPhotoUrl: 'https://picsum.photos/seed/friendsgiving/600/450',
    photoCount: 54,
    members: [
      { initials: 'NV', color: 'bg-indigo-500' },
      { initials: 'AK', color: 'bg-amber-500' },
      { initials: 'RS', color: 'bg-rose-500' },
      { initials: 'DL', color: 'bg-sky-500' },
      { initials: 'TB', color: 'bg-amber-500' },
    ],
    balance: { status: 'settled' },
  },
  {
    id: 'lake-house-july4',
    name: 'Lake House July 4th',
    location: 'Lake Winnipesaukee, NH',
    dateRange: 'Jul 3 – 6',
    startDate: '2026-07-03',
    endDate: '2026-07-06',
    coverPhotoUrl: 'https://picsum.photos/seed/lake-house/600/450',
    photoCount: 203,
    members: [
      { initials: 'NV', color: 'bg-indigo-500' },
      { initials: 'JM', color: 'bg-emerald-500' },
      { initials: 'SP', color: 'bg-rose-500' },
    ],
    balance: { status: 'owed', amount: 76 },
  },
];
