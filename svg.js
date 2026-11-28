// Creates an SVG element with attributes (and optional text content).
const NS = 'http://www.w3.org/2000/svg';
export function svgElement(tag, attrs = {}, content) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (content !== undefined) element.textContent = content;
  return element;
}
