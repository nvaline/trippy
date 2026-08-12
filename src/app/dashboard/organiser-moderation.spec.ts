import { Experience, ExperienceMember, isExperienceOrganiser } from './experience';

/**
 * The client-side mirror of `is_experience_admin()` (F-275).
 *
 * Four surfaces now ask "may I moderate this trip" — the members sheet, photo
 * detail, the comment list and the ideas tab — and all four route through one
 * predicate, because an affordance that disagrees with the server is either a
 * button that errors or a capability nobody can find.
 *
 * The rule these pin is the one that is easy to get subtly wrong: it reads the
 * **role**, not `createdBy`. `admin` is unreachable today (F-144) so in practice
 * it means "am I the owner" — but the server asks the role too, and F-243
 * established the two can diverge, which is why account deletion has to move
 * `created_by` and the `owner` role together.
 */

function member(id: string, role: ExperienceMember['role']): ExperienceMember {
  return { id, displayName: id, initials: id.slice(0, 2).toUpperCase(), color: 'bg-gray-400', role };
}

function experienceWith(members: ExperienceMember[], createdBy = 'someone-else'): Experience {
  return {
    id: 'e1',
    name: 'Kyoto',
    location: 'Kyoto, Japan',
    startDate: '2026-08-11',
    endDate: '2026-08-13',
    createdBy,
    members,
  } as Experience;
}

describe('isExperienceOrganiser', () => {
  it('is true for the owner', () => {
    const experience = experienceWith([member('me', 'owner'), member('other', 'member')]);
    expect(isExperienceOrganiser(experience, 'me')).toBe(true);
  });

  it('is true for an admin, so the predicate already works if roles become assignable', () => {
    // `admin` is unreachable today (F-144). Pinned anyway: the whole reason this
    // reads the role rather than createdBy is that it should need no edit on the
    // day a role-management RPC lands.
    const experience = experienceWith([member('me', 'admin')]);
    expect(isExperienceOrganiser(experience, 'me')).toBe(true);
  });

  it('is FALSE for an ordinary member', () => {
    // The assertion that matters. A predicate that widened to every member
    // would let any traveller delete anyone's photo, and would still pass every
    // "the organiser can moderate" test.
    const experience = experienceWith([member('me', 'member'), member('boss', 'owner')]);
    expect(isExperienceOrganiser(experience, 'me')).toBe(false);
  });

  it('is false for someone who is not in the experience at all', () => {
    const experience = experienceWith([member('boss', 'owner')]);
    expect(isExperienceOrganiser(experience, 'stranger')).toBe(false);
  });

  it('ignores createdBy — the role is what the server checks', () => {
    // Someone who created the trip but no longer holds the owner role must not
    // be treated as an organiser by the client, because is_experience_admin()
    // would refuse them. This is the divergence F-243 made possible.
    const experience = experienceWith([member('me', 'member'), member('heir', 'owner')], 'me');
    expect(isExperienceOrganiser(experience, 'me')).toBe(false);
  });

  it('is false when signed out or before the experience has loaded', () => {
    expect(isExperienceOrganiser(experienceWith([member('me', 'owner')]), null)).toBe(false);
    expect(isExperienceOrganiser(undefined, 'me')).toBe(false);
  });
});
