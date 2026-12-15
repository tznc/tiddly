import { describe, expect, it } from "vitest";

import { clozeNumbers, hasCloze, maskCloze, revealCloze, stripCloze } from "./cloze";

const line = "The {{c1::mitochondria}} makes {{c2::ATP::a molecule}} for the {{c1::cell}}.";

describe("cloze: reading deletions", () => {
  it("finds each cloze number once, in order", () => {
    expect(clozeNumbers(line)).toEqual([1, 2]);
  });

  it("does not read a normal transclusion as a cloze", () => {
    expect(hasCloze("See {{OtherTiddler}} and {{Title!!field}} and {{c1:x}}")).toBe(false);
    expect(hasCloze(line)).toBe(true);
  });

  it("strips every deletion down to its text", () => {
    expect(stripCloze(line)).toBe("The mitochondria makes ATP for the cell.");
  });
});

describe("cloze: question and answer sides", () => {
  it("hides every deletion with the asked number and shows the rest", () => {
    expect(maskCloze(line, 1)).toBe(
      "The @@.tiddly-cloze-blank [...]@@ makes ATP for the @@.tiddly-cloze-blank [...]@@.",
    );
  });

  it("shows a hint in place of the blank when there is one", () => {
    expect(maskCloze(line, 2)).toBe("The mitochondria makes @@.tiddly-cloze-blank [a molecule]@@ for the cell.");
  });

  it("highlights the asked deletions on the answer side", () => {
    expect(revealCloze(line, 2)).toBe("The mitochondria makes @@.tiddly-cloze-answer ATP@@ for the cell.");
  });
});
