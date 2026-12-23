import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Annotation } from "./pdf-core";
import { HighlightLayer, selectionOnPage } from "./highlights";

const annotation = (title: string, page: number): Annotation => ({
  title,
  pdfTitle: "Paper.pdf",
  page,
  rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }],
  quote: "quoted",
  color: "green",
  comment: "",
  kind: "text",
  snapshot: "",
});

describe("HighlightLayer", () => {
  it("places each highlight in percent of the page, so zoom needs no re-layout", () => {
    const { container } = render(<HighlightLayer annotations={[annotation("A", 1)]} onOpen={() => {}} />);
    const mark = container.querySelector<HTMLElement>(".tiddly-pdf-highlight");
    expect(mark?.style.left).toBe("10%");
    expect(mark?.style.top).toBe("20%");
    expect(mark?.style.width).toBe("50%");
    expect(mark?.dataset.color).toBe("green");
  });

  it("opens the annotation tiddler on click", async () => {
    const onOpen = vi.fn();
    const { container } = render(<HighlightLayer annotations={[annotation("A", 1)]} onOpen={onOpen} />);
    await userEvent.click(container.querySelector(".tiddly-pdf-highlight") as Element);
    expect(onOpen).toHaveBeenCalledWith("A");
  });

  it("marks the flashed highlight", () => {
    const { container } = render(<HighlightLayer annotations={[annotation("A", 1)]} onOpen={() => {}} flash="A" />);
    expect(container.querySelector(".tiddly-pdf-highlight")?.classList.contains("is-flashing")).toBe(true);
  });
});

describe("selectionOnPage", () => {
  const page = (n: number) => {
    const el = document.createElement("div");
    el.dataset.page = String(n);
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 400 }) as DOMRect;
    const span = document.createElement("span");
    span.textContent = "selected words";
    el.append(span);
    document.body.append(el);
    return { el, text: span.firstChild as Text };
  };

  const selectionOver = (from: Text, to: Text, rects: Partial<DOMRect>[]) => {
    const range = document.createRange();
    range.setStart(from, 0);
    range.setEnd(to, 8);
    range.getClientRects = () => rects as unknown as DOMRectList;
    return {
      isCollapsed: false,
      rangeCount: 1,
      getRangeAt: () => range,
      toString: () => " selected ",
    } as unknown as Selection;
  };

  it("returns the page, normalized line rects and the quote", () => {
    const { text } = page(3);
    expect(
      selectionOnPage(
        selectionOver(text, text, [
          { left: 20, top: 40, width: 60, height: 8 },
          { left: 80, top: 40, width: 40, height: 8 },
        ]),
      ),
    ).toEqual({ page: 3, rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.02 }], quote: "selected" });
  });

  it("ignores collapsed selections and ones spanning two pages", () => {
    const a = page(1);
    const b = page(2);
    expect(selectionOnPage({ isCollapsed: true, rangeCount: 1 } as Selection)).toBeNull();
    expect(selectionOnPage(selectionOver(a.text, b.text, [{ left: 0, top: 0, width: 10, height: 10 }]))).toBeNull();
  });
});
