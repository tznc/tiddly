import { afterEach, expect, it } from "vitest";
import { holdReadingPosition, isDetailsPanelShortcut } from "./details-panel";

const press = (init: KeyboardEventInit) => isDetailsPanelShortcut(new KeyboardEvent("keydown", init));

it("takes the backslash key with Cmd or Ctrl, also where a layout prints another character on it", () => {
  expect(press({ key: "\\", metaKey: true })).toBe(true);
  expect(press({ key: "\\", ctrlKey: true })).toBe(true);
  expect(press({ key: "#", code: "Backslash", ctrlKey: true })).toBe(true);
});

it("leaves typing alone: a bare backslash, and AltGr, which arrives as Ctrl+Alt", () => {
  expect(press({ key: "\\" })).toBe(false);
  expect(press({ key: "\\", ctrlKey: true, altKey: true })).toBe(false);
  expect(press({ key: "|", code: "Backslash", ctrlKey: true, shiftKey: true })).toBe(false);
});

const LINE = 20;
let lettersPerLine = 10;

const rect = (top: number, bottom: number) => ({ top, bottom, height: bottom - top }) as DOMRect;

const pageOf1000Letters = (scrollTop: number) => {
  document.body.innerHTML = `<main tabindex="0"><div class="river-hd"></div><div class="tc-story-river">${"a".repeat(1000)}</div></main>`;
  const main = document.querySelector("main")!;
  main.scrollTop = scrollTop;
  main.getBoundingClientRect = () => rect(0, 400);
  main.querySelector(".river-hd")!.getBoundingClientRect = () => rect(0, 40);
  Range.prototype.getBoundingClientRect = function (this: Range) {
    const line = (offset: number) => Math.floor(offset / lettersPerLine);
    return rect(
      line(this.startOffset) * LINE - main.scrollTop,
      (line(Math.max(this.startOffset, this.endOffset - 1)) + 1) * LINE - main.scrollTop,
    );
  };
  return main;
};

const scrollAfterRewrap = (main: Element) => {
  const restore = holdReadingPosition();
  lettersPerLine = 20;
  restore();
  return main.scrollTop;
};

const putCaret = (main: HTMLElement, offset: number) => {
  main.focus();
  document.getSelection()!.collapse(main.querySelector(".tc-story-river")!.firstChild, offset);
};

afterEach(() => {
  lettersPerLine = 10;
  document.getSelection()?.removeAllRanges();
  document.body.innerHTML = "";
  delete (Range.prototype as Partial<Range>).getBoundingClientRect;
});

it("keeps the first line below the header where it was when the text rewraps", () => {
  expect(scrollAfterRewrap(pageOf1000Letters(600))).toBe(280);
});

it("keeps the caret where it was if it is on screen", () => {
  const main = pageOf1000Letters(600);
  putCaret(main, 400);
  expect(scrollAfterRewrap(main)).toBe(200);
});

it("ignores a caret that is scrolled away, or in a note without the focus", () => {
  const away = pageOf1000Letters(600);
  putCaret(away, 900);
  expect(scrollAfterRewrap(away)).toBe(280);
  lettersPerLine = 10;
  const unfocused = pageOf1000Letters(600);
  putCaret(unfocused, 400);
  unfocused.blur();
  expect(scrollAfterRewrap(unfocused)).toBe(280);
});
