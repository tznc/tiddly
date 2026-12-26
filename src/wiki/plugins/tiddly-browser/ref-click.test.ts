import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { installRefClicks } from "./ref-click";

const REF = "https://example.com/a#:~:text=two%20words";
const open = vi.fn();
let hasView = true;

const link = () => document.querySelector("a")!;
const editor = () => document.querySelector<HTMLElement>("[contenteditable]")!;

beforeAll(() => installRefClicks(document, () => hasView, open));
beforeEach(() => {
  hasView = true;
  open.mockClear();
  document.body.innerHTML = `<div contenteditable="true" tabindex="0"><p>text <a href="${REF}">Article</a></p></div>`;
});

describe("a reference in the rich editor", () => {
  it("opens when the editor did not have the focus, every time", async () => {
    await userEvent.click(link());
    await userEvent.click(link());
    expect(open.mock.calls).toEqual([[REF], [REF]]);
  });

  it("only places the caret while the note is being edited", async () => {
    editor().focus();
    await userEvent.click(link());
    expect(open).not.toHaveBeenCalled();
    expect(editor().contains(document.activeElement)).toBe(true);
  });

  it("is left alone without the app's page view", async () => {
    hasView = false;
    await userEvent.click(link());
    expect(open).not.toHaveBeenCalled();
  });
});

describe("a reference outside the editor", () => {
  it("opens", async () => {
    document.body.innerHTML = `<a href="${REF}">Article</a>`;
    await userEvent.click(link());
    expect(open).toHaveBeenCalledWith(REF);
  });
});
