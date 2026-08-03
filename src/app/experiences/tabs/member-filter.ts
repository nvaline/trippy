/**
 * The itinerary legend's per-member filter, stored as the set of **hidden**
 * member ids.
 *
 * Storing hidden rather than visible ids is the whole point. The previous shape
 * was an allow-list of visible ids intersected with the current roster, so any
 * member who joined *after* the filter was first used was absent from the
 * stored set and their events silently stopped rendering — on a trip where
 * invites go out over time, a shared calendar quietly omitting entries.
 *
 * Inverted, "not mentioned" means "shown", so a new member is visible by
 * default and a growing roster needs no reconciliation. It also preserves the
 * deliberate "show no one" state, which a union-with-the-roster fix would have
 * destroyed: every member hidden is representable, every member shown is the
 * empty set.
 */

/** Reads persisted hidden ids, tolerating absent or corrupt storage. */
export function parseHiddenMemberIds(raw: string | null): Set<string> {
  if (raw === null) {
    return new Set();
  }

  try {
    const stored: unknown = JSON.parse(raw);
    return Array.isArray(stored) ? new Set(stored.filter((id): id is string => typeof id === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

/** A member is visible unless explicitly hidden — including members stored state has never seen. */
export function isMemberVisible(hiddenIds: ReadonlySet<string>, memberId: string): boolean {
  return !hiddenIds.has(memberId);
}

export function toggleMemberHidden(hiddenIds: ReadonlySet<string>, memberId: string): Set<string> {
  const next = new Set(hiddenIds);
  if (next.has(memberId)) {
    next.delete(memberId);
  } else {
    next.add(memberId);
  }
  return next;
}
