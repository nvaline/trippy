import { isMemberVisible, parseHiddenMemberIds, toggleMemberHidden } from './member-filter';

describe('member filter', () => {
  describe('the bug this shape exists to prevent', () => {
    it('shows a member the stored state has never seen', () => {
      // The whole finding: under the old visible-ids allow-list, anyone who
      // joined after the filter was first used was absent from storage and
      // their events silently stopped rendering. Absent must mean shown.
      const hidden = parseHiddenMemberIds(JSON.stringify(['member-a']));
      expect(isMemberVisible(hidden, 'member-joined-later')).toBe(true);
      expect(isMemberVisible(hidden, 'member-a')).toBe(false);
    });
  });

  describe('parseHiddenMemberIds', () => {
    it('treats a missing key as nothing hidden', () => {
      expect(parseHiddenMemberIds(null).size).toBe(0);
    });

    it('preserves an explicit empty list', () => {
      expect(parseHiddenMemberIds('[]').size).toBe(0);
    });

    it('round-trips stored ids', () => {
      expect([...parseHiddenMemberIds(JSON.stringify(['a', 'b']))].sort()).toEqual(['a', 'b']);
    });

    it('falls back to nothing hidden on corrupt storage', () => {
      // Better to show everything than to hide the calendar over a bad value.
      expect(parseHiddenMemberIds('not json').size).toBe(0);
      expect(parseHiddenMemberIds('{"not":"an array"}').size).toBe(0);
      expect([...parseHiddenMemberIds('["a", 5, null]')]).toEqual(['a']);
    });
  });

  describe('toggleMemberHidden', () => {
    it('hides then shows again', () => {
      const none = new Set<string>();
      const hidden = toggleMemberHidden(none, 'a');
      expect(isMemberVisible(hidden, 'a')).toBe(false);
      expect(isMemberVisible(toggleMemberHidden(hidden, 'a'), 'a')).toBe(true);
    });

    it('does not mutate the input', () => {
      const original = new Set(['a']);
      toggleMemberHidden(original, 'b');
      expect([...original]).toEqual(['a']);
    });

    it('can represent "show no one"', () => {
      // The state the old comment protected, and which a union-with-the-roster
      // fix would have destroyed. Every member hidden is still expressible.
      let hidden = new Set<string>();
      for (const id of ['a', 'b', 'c']) {
        hidden = toggleMemberHidden(hidden, id);
      }
      expect(['a', 'b', 'c'].every((id) => !isMemberVisible(hidden, id))).toBe(true);
      expect([...parseHiddenMemberIds(JSON.stringify([...hidden]))].sort()).toEqual(['a', 'b', 'c']);
    });
  });
});
