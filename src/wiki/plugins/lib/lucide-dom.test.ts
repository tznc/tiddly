import { __iconNode as settings } from "lucide-react/dist/esm/icons/settings.js";
import { describe, expect, it } from "vitest";
import { lucideSvg } from "./lucide-dom";

describe("lucideSvg", () => {
  it("builds a lucide svg element from an icon node", () => {
    const svg = lucideSvg(settings);
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.classList.contains("lucide")).toBe(true);
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.getAttribute("stroke")).toBe("currentColor");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.children).toHaveLength(settings.length);
    expect(svg.querySelector("[key]")).toBeNull();
  });
});
