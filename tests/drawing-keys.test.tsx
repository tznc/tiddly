import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

const NOTE = "Sketching";
const LIB = "$:/plugins/tiddly-app-excalidraw/editor.js";

type LiveWindow = Window &
  typeof globalThis & {
    $tw: {
      Tiddler: new (fields: Record<string, string | string[]>) => unknown;
      modules: { titles: Record<string, { exports?: unknown }> };
      wiki: { addTiddler(tiddler: unknown): void };
    };
  };

/* The editor covers the note, but the keyboard must not reach what is behind it. */
describe("keys while the drawing editor is open", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWithStandInEditor = async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc: doc, iframeWin, user } = await wiki.open();
    const win = iframeWin as LiveWindow;
    const focusAtLoad: (Element | null)[] = [];
    let modal: HTMLElement | undefined;
    win.$tw.modules.titles[LIB].exports = {
      mountEditor: (overlay: HTMLElement, props: { onClose(): void }) => {
        focusAtLoad.push(doc.activeElement);
        overlay.innerHTML = '<div class="excalidraw" tabindex="0"></div><button>Done</button>';
        overlay.querySelector("button")!.onclick = () => props.onClose();
        modal = doc.body.appendChild(doc.createElement("div"));
        modal.className = "excalidraw excalidraw-modal-container";
        modal.innerHTML = "<input />";
        return { setDark: () => {}, unmount: () => modal?.remove() };
      },
    };
    const add = (fields: Record<string, string | string[]>) => win.$tw.wiki.addTiddler(new win.$tw.Tiddler(fields));
    add({ title: "Sketch", type: "application/vnd.excalidraw+json", text: '{"type":"excalidraw","elements":[]}' });
    add({ title: NOTE, type: "text/x-markdown", text: "intro\n\n{{Sketch}}" });
    add({ title: "$:/StoryList", list: [NOTE] });
    const preview = await waitFor(() => {
      const element = doc.querySelector<HTMLElement>(`[data-tiddler-title="${NOTE}"] .tiddly-excalidraw-empty`);
      expect(element).toBeTruthy();
      return element!;
    });
    const note = preview.closest<HTMLElement>(".ProseMirror")!;
    note.focus();
    doc.getSelection()!.selectAllChildren(note);
    await user.click(preview);

    const heardByShortcuts: string[] = [];
    doc.addEventListener("keydown", (event) => heardByShortcuts.push(event.key));
    const press = (key: string, target: Element, init: KeyboardEventInit = {}) => {
      const event = new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };
    const overlay = doc.querySelector<HTMLElement>(".tiddly-excalidraw-overlay")!;
    return { doc, user, note, overlay, modal: modal!, heardByShortcuts, press, focusAtLoad };
  };

  it("takes the focus and the selection from the note, before the editor code runs", async () => {
    const { doc, overlay, focusAtLoad } = await openWithStandInEditor();

    expect(focusAtLoad).toEqual([overlay]);
    expect(doc.activeElement).toBe(overlay);
    expect(doc.getSelection()!.rangeCount).toBe(0);
  });

  it("keeps shortcuts from the wiki, wherever the focus is in the editor", async () => {
    const { doc, overlay, modal, heardByShortcuts, press } = await openWithStandInEditor();

    for (const target of [overlay, overlay.querySelector(".excalidraw")!, modal.querySelector("input")!, doc.body]) {
      for (const key of ["k", "n"]) press(key, target, { ctrlKey: true });
      press("n", target, { altKey: true });
      press("Enter", target, { ctrlKey: true });
      press("r", target);
    }

    expect(heardByShortcuts).toEqual([]);
    expect(doc.querySelector('[role="dialog"] [cmdk-input]')).toBeNull();
  });

  it("leaves typing and the keys Excalidraw listens for on the page", async () => {
    const { user, overlay, modal, heardByShortcuts, press } = await openWithStandInEditor();
    const input = modal.querySelector("input")!;

    await user.type(input, "hello");
    expect(input.value).toBe("hello");
    expect(press("c", overlay, { ctrlKey: true }).defaultPrevented).toBe(false);

    heardByShortcuts.length = 0;
    for (const key of ["Shift", "Alt", "Control", "Meta", "Escape", "Enter"]) press(key, overlay);
    expect(heardByShortcuts).toEqual(["Shift", "Alt", "Control", "Meta", "Escape", "Enter"]);
  });

  it("stops every key aimed at something behind the editor", async () => {
    const { note, heardByShortcuts, press } = await openWithStandInEditor();
    let reached = 0;
    note.addEventListener("keydown", () => reached++);

    for (const key of ["x", "Backspace", "Enter", "Escape"]) expect(press(key, note).defaultPrevented).toBe(true);

    expect(reached).toBe(0);
    expect(heardByShortcuts).toEqual([]);
  });

  it("gives the focus to the note's frame on close, and the keys back to the wiki", async () => {
    const { doc, user, overlay, heardByShortcuts, press } = await openWithStandInEditor();

    await user.click(overlay.querySelector("button")!);

    expect(doc.querySelector(".tiddly-excalidraw-overlay")).toBeNull();
    expect(doc.activeElement).toBe(doc.querySelector(`.tc-tiddler-frame[data-tiddler-title="${NOTE}"]`));
    press("x", doc.activeElement!);
    expect(heardByShortcuts).toEqual(["x"]);
  });
});
