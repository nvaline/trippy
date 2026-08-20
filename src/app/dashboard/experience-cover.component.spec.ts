import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExperienceCoverComponent } from './experience-cover.component';
import { Experience } from './experience';

/**
 * What the cover renders (F-086).
 *
 * The gradient module's own spec proves the colours are stable and readable.
 * These prove the component makes the right *choice* — and in particular that
 * the empty state emits **no `<img>` at all**, which is the whole finding.
 *
 * An unset cover used to mean a request to picsum.photos for a stranger's
 * photograph on every dashboard load. A version of this that "fixed" it by
 * pointing the same `<img>` at a bundled default asset would look identical in
 * a screenshot and would still be wrong: the point is that nothing is fetched.
 * Asserting on the absence of the tag is the only assertion that can tell those
 * two apart.
 */
describe('ExperienceCoverComponent', () => {
  let fixture: ComponentFixture<ExperienceCoverComponent>;

  function experienceWith(cover: string | null): Experience {
    return {
      id: 'b7c4e2a0-1111-4222-8333-444455556666',
      name: 'Kyoto Autumn 2026',
      location: 'Kyoto, Japan',
      dateRange: 'Nov 2 - Nov 9',
      startDate: '2026-11-02',
      endDate: '2026-11-09',
      coverUrl: cover,
      coverPath: cover ? 'media/kyoto.jpg' : null,
      photoCount: 0,
      members: [],
      createdBy: 'someone',
      latitude: null,
      longitude: null,
    };
  }

  function render(cover: string | null, size: 'sm' | 'lg' = 'lg') {
    fixture = TestBed.createComponent(ExperienceCoverComponent);
    fixture.componentRef.setInput('experience', experienceWith(cover));
    fixture.componentRef.setInput('size', size);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [ExperienceCoverComponent] }).compileComponents();
  });

  it('renders the chosen photo when there is one', () => {
    const host = render('https://example.supabase.co/signed/kyoto.jpg?token=abc');
    const img = host.querySelector('img');

    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toContain('kyoto.jpg');
    // The name is the alt text — a cover is decorative to a sighted user and
    // the only identifier to a screen reader.
    expect(img!.getAttribute('alt')).toBe('Kyoto Autumn 2026');
  });

  it('renders NO img at all when no cover is set', () => {
    const host = render(null);

    expect(host.querySelector('img')).toBeNull();
  });

  it('draws a gradient with the name over it instead', () => {
    const host = render(null);

    expect(host.textContent).toContain('Kyoto Autumn 2026');
    expect(host.querySelector<HTMLElement>('[style*="background-image"]')?.style.backgroundImage).toContain(
      'linear-gradient',
    );
  });

  it('withholds the gradient label when the caller prints the name itself', () => {
    // The dashboard hero writes the name over its scrim; a second centred copy
    // behind it reads as a rendering mistake. The gradient itself stays.
    fixture = TestBed.createComponent(ExperienceCoverComponent);
    fixture.componentRef.setInput('experience', experienceWith(null));
    fixture.componentRef.setInput('showName', false);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;

    expect(host.textContent).not.toContain('Kyoto Autumn 2026');
    expect(host.querySelector<HTMLElement>('[style*="background-image"]')).not.toBeNull();
  });

  it('scales the name with the tile, so a list row stays legible', () => {
    // Two call sites render at wildly different sizes — a 56px calendar row and
    // a full-width dashboard card. One font size cannot serve both.
    const small = render(null, 'sm').querySelector('span span')!.className;
    fixture.destroy();
    const large = render(null, 'lg').querySelector('span span')!.className;

    expect(small).not.toBe(large);
  });
});
