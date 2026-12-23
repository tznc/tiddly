import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RegionCapture, regionText } from "./region";

const sized = (el: Element, box: { left: number; top: number; width: number; height: number }) => {
  el.getBoundingClientRect = () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height }) as DOMRect;
};

describe("RegionCapture", () => {
  it("reports a dragged box in page space", async () => {
    const onRegion = vi.fn();
    const { container } = render(<RegionCapture onRegion={onRegion} />);
    const overlay = container.querySelector(".tiddly-pdf-region-capture") as HTMLElement;
    sized(overlay, { left: 100, top: 0, width: 200, height: 400 });
    const user = userEvent.setup();
    await user.pointer([
      { keys: "[MouseLeft>]", target: overlay, coords: { clientX: 120, clientY: 40 } },
      { target: overlay, coords: { clientX: 200, clientY: 120 } },
      { keys: "[/MouseLeft]", target: overlay, coords: { clientX: 220, clientY: 160 } },
    ]);
    expect(onRegion).toHaveBeenCalledWith({ x: 0.1, y: 0.1, w: 0.5, h: 0.3 });
  });

  it("ignores a click", async () => {
    const onRegion = vi.fn();
    const { container } = render(<RegionCapture onRegion={onRegion} />);
    const overlay = container.querySelector(".tiddly-pdf-region-capture") as HTMLElement;
    sized(overlay, { left: 0, top: 0, width: 200, height: 400 });
    await userEvent.setup().pointer({ keys: "[MouseLeft]", target: overlay, coords: { clientX: 50, clientY: 50 } });
    expect(onRegion).not.toHaveBeenCalled();
  });
});

describe("regionText", () => {
  it("reads the text-layer spans of a page inside the box", () => {
    const page = document.createElement("div");
    sized(page, { left: 0, top: 0, width: 200, height: 400 });
    const layer = document.createElement("div");
    layer.className = "textLayer";
    for (const [text, left, top] of [
      ["Figure", 20, 40],
      ["1", 90, 40],
      ["Body text", 20, 300],
    ] as const) {
      const span = document.createElement("span");
      span.textContent = text;
      sized(span, { left, top, width: 60, height: 10 });
      layer.append(span);
    }
    page.append(layer);
    expect(regionText(page, { x: 0, y: 0, w: 1, h: 0.5 })).toBe("Figure 1");
  });
});
