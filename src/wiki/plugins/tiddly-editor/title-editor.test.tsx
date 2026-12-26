import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { focusNoteText } from "../lib/focus-note";
import { TitleEditor } from "./title-editor";

const HINT = "Click to edit the title";
const pause = () => new Promise((resolve) => setTimeout(resolve, 800));

class FakeTiddler {
  fields: Record<string, unknown>;
  constructor(...parts: (FakeTiddler | Record<string, unknown>)[]) {
    this.fields = Object.assign({}, ...parts.map((part) => (part instanceof FakeTiddler ? part.fields : part)));
  }
}

const store = new Map<string, FakeTiddler>();
const onRenamed = vi.fn();

function openNote(title: string): HTMLElement {
  store.set(title, new FakeTiddler({ title, text: "milk" }));
  render(
    <div className="tc-tiddler-frame">
      <button type="button">More</button>
      <TitleEditor tiddlerTitle={title} onRenamed={onRenamed} />
      <div className="ProseMirror" contentEditable />
    </div>,
  );
  return screen.getByRole("textbox", { name: "Title" });
}

describe("title field", () => {
  const user = userEvent.setup();

  beforeEach(() => {
    vi.stubGlobal("$tw", {
      Tiddler: FakeTiddler,
      wiki: {
        getTiddler: (title: string) => store.get(title),
        tiddlerExists: (title: string) => store.has(title),
        isShadowTiddler: () => false,
        filterTiddlers: () => [],
        getTiddlersWithTag: () => [],
        relinkTiddler: () => {},
        addTiddler: (tiddler: FakeTiddler) => store.set(String(tiddler.fields.title), tiddler),
        deleteTiddler: (title: string) => store.delete(title),
      },
    });
  });

  afterEach(() => {
    cleanup();
    store.clear();
    onRenamed.mockClear();
    vi.unstubAllGlobals();
  });

  it("shows the name of a note without one as a placeholder, not as text", async () => {
    const title = openNote("Untitled 2");
    expect(title.textContent).toBe("");
    expect(title.getAttribute("aria-placeholder")).toBe("Untitled 2");

    await user.click(title);
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(title.textContent).toBe("");
    expect(onRenamed).not.toHaveBeenCalled();

    await user.click(title);
    await user.keyboard("Groceries{Enter}");
    expect([...store.keys()]).toEqual(["Groceries"]);
    expect(store.get("Groceries")?.fields.text).toBe("milk");
  });

  it("shows the placeholder again once a name is deleted, and puts the name back on leaving", async () => {
    const title = openNote("Shopping");
    title.innerHTML = "<br>";
    fireEvent.input(title);
    expect(title.childNodes).toHaveLength(0);
    fireEvent.blur(title);
    expect(title.textContent).toBe("Shopping");
  });

  it("pastes two lines as one line of plain text", async () => {
    const title = openNote("Shopping");
    await user.click(title);
    window.getSelection()?.selectAllChildren(title);
    await user.paste("Quarterly plan \r\n\r\n  draft for review");
    expect(title.textContent).toBe("Quarterly plan draft for review");
    await user.keyboard(" 2{Enter}");
    expect([...store.keys()]).toEqual(["Quarterly plan draft for review 2"]);
  });

  it("keeps the title when the clipboard has no text", async () => {
    const title = openNote("Shopping");
    await user.click(title);
    window.getSelection()?.selectAllChildren(title);
    expect(fireEvent.paste(title, { clipboardData: { getData: () => "" } })).toBe(false);
    expect(title.textContent).toBe("Shopping");
  });

  // Text that is dropped on the field does not pass through the paste handler.
  it("saves a title of two lines as one", () => {
    const title = openNote("Shopping");
    title.textContent = "Quarter one\nQuarter two";
    fireEvent.blur(title);
    expect([...store.keys()]).toEqual(["Quarter one Quarter two"]);
  });

  it("takes plain text only where the engine can, and stays editable where it cannot", () => {
    expect(openNote("Shopping").getAttribute("contenteditable")).toBe("true");
    cleanup();
    // jsdom has no contentEditable property. An engine that knows the value reads it back.
    Object.defineProperty(HTMLElement.prototype, "contentEditable", {
      configurable: true,
      get(this: HTMLElement) {
        return this.getAttribute("contenteditable");
      },
    });
    const title = openNote("Shopping");
    expect(title.getAttribute("contenteditable")).toBe("plaintext-only");
    delete (HTMLElement.prototype as { contentEditable?: string }).contentEditable;

    // A note's text that renders late must not take the cursor out of the title.
    document.querySelector(".tc-tiddler-frame")?.setAttribute("data-tiddler-title", "Shopping");
    const body = document.querySelector<HTMLElement>(".ProseMirror")!;
    body.setAttribute("contenteditable", "true");
    body.remove();
    vi.useFakeTimers();
    focusNoteText(document, "Shopping");
    title.focus();
    document.querySelector(".tc-tiddler-frame")?.append(body);
    vi.runAllTimers();
    vi.useRealTimers();
    expect(document.activeElement).toBe(title);
  });

  for (const key of ["Enter", "Tab"]) {
    for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
      it(`leaves ${key} to an unfinished Japanese word ${JSON.stringify(composing)}`, () => {
        const title = openNote("Shopping");
        title.focus();
        expect(fireEvent.keyDown(title, { key, ...composing })).toBe(true);
        expect(document.activeElement).toBe(title);
      });
    }
  }

  it("says that the title can be edited when the mouse rests on it", async () => {
    const title = openNote("Shopping");
    await user.hover(title);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect((await screen.findByRole("tooltip")).textContent).toBe(HINT);
    await user.unhover(title);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("says so on keyboard focus until typing starts", async () => {
    openNote("Shopping");
    await user.tab();
    await user.tab();
    expect((await screen.findByRole("tooltip")).textContent).toBe(HINT);
    await user.keyboard("s");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("stays quiet while the title is edited and on touch", async () => {
    const title = openNote("Shopping");
    await user.pointer({ target: title, keys: "[TouchA]" });
    await pause();
    expect(screen.queryByRole("tooltip")).toBeNull();

    await user.click(title);
    await user.unhover(title);
    await user.hover(title);
    await pause();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
