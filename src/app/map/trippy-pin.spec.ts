import { Experience } from '../dashboard/experience';
import { pinPopup, trippyPinIcon } from './trippy-pin';

/**
 * The brand pin and its popup.
 *
 * The pin exists because `L.Icon.Default` locates its marker images by
 * runtime stylesheet inspection, which breaks under bundlers — so every pin
 * on the shipped map was INVISIBLE: working tooltips anchored to nothing.
 * These pin the two properties that prevent a quiet return to that state,
 * and the injection-safety of the one new surface that renders user text.
 */

function experience(overrides: Partial<Experience>): Experience {
  return {
    id: 'e1',
    name: 'Tahoe Trip',
    location: 'Lake Tahoe, CA',
    dateRange: 'Aug 17 – 23',
    startDate: '2026-08-17',
    endDate: '2026-08-23',
    coverUrl: null,
    coverPath: null,
    photoCount: 0,
    members: [],
    createdBy: 'u1',
    latitude: null,
    longitude: null,
    ...overrides,
  } as Experience;
}

describe('trippyPinIcon', () => {
  it('is a divIcon showing the shipped brand asset — never L.Icon.Default and its 404 images', () => {
    const icon = trippyPinIcon();
    const html = String(icon.options.html);

    expect(icon.options.className).toContain('trippy-pin');
    expect(html).toContain('/assets/images/trippy_logo_icon-80.png');
  });

  it('anchors at the tail tip, so the pin points at the place rather than floating beside it', () => {
    const { iconAnchor, iconSize } = trippyPinIcon().options;
    const [width, height] = iconSize as [number, number];
    const [ax, ay] = iconAnchor as [number, number];

    expect(ax).toBe(width / 2);
    expect(ay).toBe(height);
  });
});

describe('pinPopup', () => {
  it('renders the trip and wires the open button', () => {
    let opened = 0;
    const popup = pinPopup(experience({}), () => opened++);

    expect(popup.textContent).toContain('Tahoe Trip');
    expect(popup.textContent).toContain('Lake Tahoe, CA · Aug 17 – 23');
    popup.querySelector('button')!.click();
    expect(opened).toBe(1);
  });

  it('treats a hostile name as text — the F-188 sink, one surface over', () => {
    // tooltip-label.ts exists because a user-typed name once reached Leaflet's
    // innerHTML assignment. The popup is a new surface rendering the same
    // user-typed fields; this pins that it never parses them.
    const hostile = experience({ name: '<img src=x onerror="window.__pwned=true">', location: '<b>bold</b>' });
    const popup = pinPopup(hostile, () => undefined);

    expect(popup.querySelector('img')).toBeNull();
    expect(popup.querySelector('b')).toBeNull();
    expect(popup.textContent).toContain('<img src=x onerror=');
  });

  it('drops the separator when there is no location, rather than rendering " · dates"', () => {
    const popup = pinPopup(experience({ location: '' }), () => undefined);
    expect(popup.textContent).not.toContain('·');
    expect(popup.textContent).toContain('Aug 17 – 23');
  });
});
