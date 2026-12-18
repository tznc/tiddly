import { describe, expect, it } from "vitest";
import { markHits } from "./search-marks";

const layer = (...texts: string[]) => {
  const root = document.createElement("div");
  for (const text of texts) {
    const span = document.createElement("span");
    span.textContent = text;
    root.append(span);
  }
  return root;
};

describe("markHits", () => {
  it("wraps only the matched characters, flagging the current hit", () => {
    const root = layer("Attention is all", "you need attention");
    markHits([...root.querySelectorAll("span")], "attention", 1);
    expect(root.innerHTML).toBe(
      '<span><mark class="tiddly-pdf-hit">Attention</mark> is all</span>' +
        '<span>you need <mark class="tiddly-pdf-hit is-current">attention</mark></span>',
    );
  });

  it("restores the original text when the search clears or changes", () => {
    const root = layer("Attention is all");
    const spans = [...root.querySelectorAll("span")];
    markHits(spans, "is", -1);
    markHits(spans, "all", -1);
    expect(root.innerHTML).toBe('<span>Attention is <mark class="tiddly-pdf-hit">all</mark></span>');
    markHits(spans, "", -1);
    expect(root.innerHTML).toBe("<span>Attention is all</span>");
  });
});
