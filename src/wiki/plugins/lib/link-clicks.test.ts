import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installLinkClicks } from "./link-clicks";

const HREF = "https://example.com/a#:~:text=two%20words";
const open = vi.fn();
let stop: () => void;

const link = () => document.querySelector("a")!;
const editor = () => document.querySelector<HTMLElement>("[contenteditable]")!;

beforeEach(() => {
  open.mockClear();
  document.body.innerHTML = `<div contenteditable="true" tabindex="0"><p>text <a href="${HREF}">Article</a></p></div>`;
  stop = installLinkClicks(document, () => true, open, true);
});
afterEach(() => stop());

describe("a link in the rich editor", () => {
  it("opens when the editor did not have the focus, every time", async () => {
    await userEvent.click(link());
    await userEvent.click(link());
    expect(open.mock.calls).toEqual([[HREF], [HREF]]);
  });

  it("opens once for a double click", async () => {
    await userEvent.dblClick(link());
    expect(open.mock.calls).toEqual([[HREF]]);
  });

  it("does not open when the pointer is dragged to select part of its text", async () => {
    const user = userEvent.setup();
    await user.pointer([
      { keys: "[MouseLeft>]", target: link(), coords: { clientX: 10, clientY: 5 } },
      { coords: { clientX: 95, clientY: 5 } },
      { keys: "[/MouseLeft]" },
    ]);
    expect(open).not.toHaveBeenCalled();
  });

  it("only places the caret while the note is being edited", async () => {
    editor().focus();
    await userEvent.click(link());
    expect(open).not.toHaveBeenCalled();
    expect(editor().contains(document.activeElement)).toBe(true);
  });
});

describe("a link outside the editor", () => {
  it("opens once for a double click, and the page stays", async () => {
    document.body.innerHTML = `<a href="${HREF}">Article</a>`;
    const clicks: Event[] = [];
    const seen = (event: Event) => clicks.push(event);
    window.addEventListener("click", seen, true);
    await userEvent.dblClick(link());
    window.removeEventListener("click", seen, true);
    expect(open.mock.calls).toEqual([[HREF]]);
    expect(clicks.map((event) => event.defaultPrevented)).toEqual([true, true]);
  });

  it("opens an address with white space around it", async () => {
    document.body.innerHTML = `<a href=" ${HREF} ">Article</a>`;
    stop();
    stop = installLinkClicks(document, (href) => /^https?:\/\//i.test(href), open);
    await userEvent.click(link());
    expect(open.mock.calls).toEqual([[HREF]]);
  });

  it("opens, unless something else took the click", async () => {
    document.body.innerHTML = `<a href="${HREF}">Article</a>`;
    await userEvent.click(link());
    expect(open).toHaveBeenCalledWith(HREF);
    open.mockClear();
    link().addEventListener("click", (event) => event.preventDefault());
    stop();
    stop = installLinkClicks(document, () => true, open);
    await userEvent.click(link());
    expect(open).not.toHaveBeenCalled();
  });
});
