import * as L from 'leaflet';
import { Experience } from '../dashboard/experience';

/**
 * The map pin, and the popup a tap on it opens.
 *
 * ## Why this exists: the default pins were INVISIBLE (F-107 follow-up)
 *
 * `L.marker()` with no icon uses `L.Icon.Default`, which locates its images
 * by inspecting the stylesheet URL at runtime — a detection that breaks under
 * any bundler, this one included. The marker still existed (tooltips worked,
 * clicks worked), but its image request 404'd, so the map rendered working
 * tooltips anchored to nothing. A `divIcon` removes the image request
 * entirely: the pin is DOM we own, styled in map.component.css, showing the
 * brand mark that already ships for the header (trippy_logo_icon-80.png,
 * 5,666 bytes, 2x a 40px render — F-263's arithmetic).
 *
 * ## Everything here is DOM nodes, never HTML strings (F-188)
 *
 * Leaflet assigns string content with `innerHTML`, and experience names and
 * locations are user-typed. `tooltip-label.ts` exists because that exact sink
 * shipped once already. The popup builds every element with `textContent`;
 * the pin's own markup is static so its `html` string carries no user input.
 */

/** Height of the pin above its anchor tip, for anchoring math. */
const PIN_SIZE = 40;
const TAIL = 7;

export function trippyPinIcon(): L.DivIcon {
  return L.divIcon({
    // Static markup only — no user input may ever be interpolated here.
    html:
      '<div class="trippy-pin__chip">' +
      `<img src="/assets/images/trippy_logo_icon-80.png" alt="" width="28" height="28" />` +
      '</div><div class="trippy-pin__tail"></div>',
    className: 'trippy-pin',
    iconSize: [PIN_SIZE, PIN_SIZE + TAIL],
    // The tip of the tail is the geographic point.
    iconAnchor: [PIN_SIZE / 2, PIN_SIZE + TAIL],
    popupAnchor: [0, -(PIN_SIZE + TAIL + 2)],
    tooltipAnchor: [0, -(PIN_SIZE + TAIL + 2)],
  });
}

/**
 * The popup: name, when, where, and an explicit way in. A tap on a pin used
 * to navigate IMMEDIATELY, which on a map with close-together pins meant
 * committing to whichever trip the fat-finger landed on, with no way to see
 * which before leaving the page.
 */
export function pinPopup(experience: Experience, onOpen: () => void): HTMLElement {
  const root = document.createElement('div');
  root.className = 'trippy-pin-popup';

  const name = document.createElement('p');
  name.className = 'trippy-pin-popup__name';
  name.textContent = experience.name;
  root.appendChild(name);

  const meta = document.createElement('p');
  meta.className = 'trippy-pin-popup__meta';
  meta.textContent = experience.location ? `${experience.location} · ${experience.dateRange}` : experience.dateRange;
  root.appendChild(meta);

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'trippy-pin-popup__open';
  open.textContent = 'Open trip →';
  open.addEventListener('click', onOpen);
  root.appendChild(open);

  return root;
}
