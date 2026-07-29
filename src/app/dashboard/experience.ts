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
  coverPhotoUrl: string;
  photoCount: number;
  members: ExperienceMember[];
  balance: Balance;
}

export function mockPhotoThumbnails(experience: Experience, max = 9): string[] {
  const count = Math.min(experience.photoCount, max);
  return Array.from({ length: count }, (_, i) => `https://picsum.photos/seed/${experience.id}-${i}/400/400`);
}

export const MOCK_EXPERIENCES: Experience[] = [
  {
    id: 'tahoe-2026',
    name: 'Tahoe Trip 2026',
    location: 'Lake Tahoe, CA',
    dateRange: 'Jun 12 – 15',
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
