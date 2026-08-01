export interface FriendUser {
  id: string;
  displayName: string;
  initials: string;
  color: string;
}

export interface FriendRequestSummary {
  friendshipId: string;
  user: FriendUser;
  createdAt: Date;
}

export interface FriendSummary {
  friendshipId: string;
  user: FriendUser;
  since: Date;
}

export type Relationship = 'none' | 'pending-outgoing' | 'pending-incoming' | 'friends';

export interface UserSearchResult extends FriendUser {
  relationship: Relationship;
}
