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

describe("cloze: links with :: or }} in their target", () => {
  const links = [
    "[[std::vector]]",
    "[[a}}b]]",
    "[[std::vector|a}}b]]",
    "[std::vector](<#std::vector>)",
    "[a}}b](<#a}}b>)",
    "[it](#std::vector)",
  ];

  it("keeps a link whole on both card sides", () => {
    for (const link of links) {
      const text = `See {{c1::${link}::${link}}} now`;
      expect(stripCloze(text)).toBe(`See ${link} now`);
      expect(maskCloze(text, 1)).toBe(`See @@.tiddly-cloze-blank [${link}]@@ now`);
      expect(revealCloze(text, 1)).toBe(`See @@.tiddly-cloze-answer ${link}@@ now`);
    }
  });

  it("reads an unclosed link as plain text", () => {
    expect(stripCloze("{{c1::[[a}} and [[b]]")).toBe("[[a and [[b]]");
    expect(stripCloze("{{c1::[[a::hint}} ]")).toBe("[[a ]");
    expect(stripCloze("{{c1::[a](<#b}} c")).toBe("[a](<#b c");
  });

  it("stays fast on a long line", () => {
    for (const part of ["{{c1::[[", "{{c1::[a](<#", "{{c1::[a](#", "[[", "\\[", "["]) {
      const text = `{{c1::${part.repeat(Math.ceil(50000 / part.length))}`;
      const start = performance.now();
      hasCloze(text);
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });
});
