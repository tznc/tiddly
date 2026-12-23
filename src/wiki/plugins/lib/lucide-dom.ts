/**
 * Builds a lucide icon as a DOM element, for plugins that render without
 * React. Pass an icon node from lucide-react's per-icon module:
 * `import { __iconNode } from "lucide-react/dist/esm/icons/settings.js"`.
 */
export type LucideIconNode = ReadonlyArray<readonly [string, Readonly<Record<string, string>>]>;

const SVG_NS = "http://www.w3.org/2000/svg";

export const lucideSvg = (node: LucideIconNode, size = 16): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, "svg");
  const attrs: Record<string, string> = {
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  };
  for (const [name, value] of Object.entries(attrs)) svg.setAttribute(name, value);
  for (const [tag, childAttrs] of node) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(childAttrs)) {
      if (name !== "key") child.setAttribute(name, value);
    }
    svg.appendChild(child);
  }
  return svg;
};
