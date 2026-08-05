import * as L from 'leaflet';
import { tooltipLabel } from './tooltip-label';

/**
 * F-188. An experience name reached `bindTooltip()` as a string, and Leaflet's
 * `DivOverlay._updateContent` assigns a string with `node.innerHTML = content`
 * — so a user-typed name was parsed as HTML and rendered to every member of
 * the experience. The deployed CSP blocked script execution, but not styles,
 * and not `<a href>`; `ng serve` sends no CSP at all.
 *
 * The middle test is the guard: it feeds `tooltipLabel()` — the exact function
 * `MapComponent.addMarker` calls — through a real Leaflet tooltip and asserts
 * nothing is constructed. Reverting the helper to `return name` fails it.
 *
 * The first test documents Leaflet's string branch instead of asserting a
 * requirement, so that if a dependency bump ever makes strings safe, this says
 * so out loud rather than quietly passing.
 */
describe('map tooltip injection (F-188)', () => {
  let container: HTMLDivElement;
  let map: L.Map;

  const HOSTILE = '<img src=x onerror="1"><a href="https://evil.example">click</a>';

  beforeEach(() => {
    container = document.createElement('div');
    // Leaflet refuses to render into a zero-size element.
    container.style.width = '400px';
    container.style.height = '300px';
    document.body.appendChild(container);
    map = L.map(container).setView([0, 0], 2);
  });

  afterEach(() => {
    map.remove();
    container.remove();
  });

  function render(content: string | HTMLElement): HTMLElement {
    const marker = L.marker([0, 0]).addTo(map).bindTooltip(content);
    marker.openTooltip();
    const el = marker.getTooltip()?.getElement();
    if (!el) {
      throw new Error('tooltip did not render');
    }
    return el;
  }

  it('parses a raw string as HTML — the sink the helper exists to avoid', () => {
    const el = render(HOSTILE);

    expect(el.querySelector('img')).withContext('Leaflet parsed the string').not.toBeNull();
    expect(el.querySelector('a')).not.toBeNull();
  });

  it('injects nothing when the content comes from tooltipLabel', () => {
    const el = render(tooltipLabel(HOSTILE));

    expect(el.querySelector('img')).withContext('no element was constructed').toBeNull();
    expect(el.querySelector('a')).toBeNull();
    expect(el.textContent).withContext('shown as literal text').toContain(HOSTILE);
  });

  it('keeps an ordinary name readable', () => {
    const el = render(tooltipLabel('Tahoe Trip 2026'));

    expect(el.textContent).toContain('Tahoe Trip 2026');
  });
});
