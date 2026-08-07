import { initialsForName, presentableName } from './experience';

/**
 * F-228 made `display_name` visible on every surface inside an experience,
 * where previously only initials appeared. `handle_new_user` defaults that
 * column to the raw email (F-124, measured at 2 of 5 profiles on dev), so
 * without this helper the fix would have turned a latent defect into members
 * reading each other's addresses.
 *
 * The rule is deliberately narrow: strip the domain only when the whole string
 * is an address. A name that merely contains an "@" is a name.
 */
describe('presentableName', () => {
  it('leaves a real name alone', () => {
    expect(presentableName('Ada Lovelace')).toBe('Ada Lovelace');
  });

  it('reduces a bare email to its local part', () => {
    expect(presentableName('ada@example.com')).toBe('ada');
    expect(presentableName('dev4@trippy.local')).toBe('dev4');
  });

  it('handles the subdomain and plus-address forms', () => {
    expect(presentableName('ada.lovelace+trips@mail.example.co.uk')).toBe('ada.lovelace+trips');
  });

  it('does not touch a name that merely contains an @', () => {
    // The point is to avoid printing an address, not to reformat names.
    expect(presentableName('Ada @ Work')).toBe('Ada @ Work');
    expect(presentableName('@ada')).toBe('@ada');
    expect(presentableName('ada@localhost')).toBe('ada@localhost'); // no dotted domain
  });

  it('trims, and names an empty value rather than rendering nothing', () => {
    expect(presentableName('  Ada  ')).toBe('Ada');
    expect(presentableName('')).toBe('Unknown user');
    expect(presentableName('   ')).toBe('Unknown user');
  });

  it('feeds initials, so an email-named member reads as their local part', () => {
    // The order matters: initials are taken from the presentable form, so
    // "dev4@trippy.local" gives DE from "dev4" rather than from the address.
    expect(initialsForName(presentableName('dev4@trippy.local'))).toBe('DE');
    expect(initialsForName(presentableName(''))).toBe('UN');
  });
});
