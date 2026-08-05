/**
 * Builds the DOM node a map marker's tooltip renders (F-188).
 *
 * Exists as a function so the injection guard has something to test. Leaflet's
 * `DivOverlay._updateContent` branches on content type: a string is assigned
 * with `node.innerHTML = content`, anything else with `node.appendChild()`.
 * Passing an experience name straight to `bindTooltip()` therefore parsed a
 * user-typed value as HTML and rendered it to every member of the experience.
 *
 * Returning an element removes the sink instead of escaping the input, so it
 * stays correct for any name. Callers must pass the result through unchanged —
 * converting it back to a string (`.outerHTML`, template interpolation) puts
 * the sink back.
 */
export function tooltipLabel(name: string): HTMLElement {
  const label = document.createElement('span');
  label.textContent = name;
  return label;
}
