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
      'The <span class="tiddly-cloze-blank">[...]</span> makes ATP for the <span class="tiddly-cloze-blank">[...]</span>.',
    );
  });

  it("shows a hint in place of the blank when there is one", () => {
    expect(maskCloze(line, 2)).toBe(
      'The mitochondria makes <span class="tiddly-cloze-blank">[a molecule]</span> for the cell.',
    );
  });

  it("highlights the asked deletions on the answer side", () => {
    expect(revealCloze(line, 2)).toBe(
      'The mitochondria makes <span class="tiddly-cloze-answer">ATP</span> for the cell.',
    );
  });

  it("adds no markup where it would show as text: in code, or in a note type without HTML", () => {
    expect(maskCloze("Run `git {{c1::rebase}}` now", 1)).toBe("Run `git [...]` now");
    expect(revealCloze("Run `git {{c1::rebase}}` now", 1)).toBe("Run `git rebase` now");
    expect(maskCloze(line, 2, false)).toBe("The mitochondria makes [a molecule] for the cell.");
    expect(revealCloze(line, 2, false)).toBe("The mitochondria makes ATP for the cell.");
  });
});
