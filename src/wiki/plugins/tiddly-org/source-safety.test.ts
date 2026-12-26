import { codeFolding, foldedRanges, foldEffect } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { sourceExtensions } from "./source-safety";

let view: EditorView;
afterEach(() => view.destroy());

const open = (doc: string, cursor = 0): EditorView => {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [sourceExtensions(doc), codeFolding()],
    }),
  });
  view.dispatch({ selection: { anchor: cursor } });
  return view;
};

const press = (key: string, init: KeyboardEventInit = {}): boolean =>
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );

const RENT = "* TODO Pay the rent\nDEADLINE: <2026-12-31 Thu>\nbank details\n";

describe("org source editor keys", () => {
  it("leaves Ctrl+Enter to the wiki's save key", () => {
    open(RENT, 5);
    const unhandled = press("Enter", { ctrlKey: true, keyCode: 13 });
    expect(view.state.sliceDoc()).toBe(RENT);
    expect(unhandled).toBe(true);
  });

  const doc = "* Groceries\nalarm code is 4711\n* Work\n";
  const from = doc.indexOf("\n");
  const to = doc.indexOf("\n* Work");

  it.each([
    ["Backspace after the hidden text", "Backspace", to, {}],
    ["Delete before the hidden text", "Delete", from, {}],
    ["Ctrl+Backspace after the hidden text", "Backspace", to, { ctrlKey: true }],
    ["Backspace at the start of the next heading", "Backspace", to + 1, {}],
    ["Delete after the hidden text", "Delete", to, {}],
  ])("unfolds instead of deleting: %s", (_, key, cursor, init) => {
    open(doc, cursor);
    view.dispatch({ effects: foldEffect.of({ from, to }) });
    press(key, { keyCode: key === "Backspace" ? 8 : 46, ...init });
    expect(view.state.sliceDoc()).toBe(doc);
    expect(foldedRanges(view.state).size).toBe(0);
  });

  it("still deletes visible text of a folded heading", () => {
    open(doc, from);
    view.dispatch({ effects: foldEffect.of({ from, to }) });
    press("Backspace", { keyCode: 8 });
    expect(view.state.sliceDoc()).toBe(doc.replace("Groceries", "Grocerie"));
    expect(foldedRanges(view.state).size).toBe(1);
  });
});

describe("org source editor line endings", () => {
  it.each([
    ["CRLF", "* One\r\ntwo\r\n"],
    ["mixed", "* One\ntwo\r\nthree\n"],
    ["old Mac", "* One\rtwo\r"],
  ])("keeps every byte of a %s file", (_, text) => {
    open(text);
    view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(view.state.sliceDoc()).toBe(`x${text}`);
  });

  it("types a new line in the file's own style", () => {
    open("one\r\ntwo\r\n", 3);
    press("Enter", { keyCode: 13 });
    expect(view.state.sliceDoc()).toBe("one\r\n\r\ntwo\r\n");
  });

  it.each([
    ["one\r\n", "a\nb"],
    ["one\n", "a\r\nb"],
  ])("pastes in the file's own style into %j", (text, pasted) => {
    open(text);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { getData: () => pasted, types: ["text/plain"] },
    });
    view.contentDOM.dispatchEvent(event);
    const eol = text.slice(3);
    expect(view.state.sliceDoc()).toBe(`a${eol}b${text}`);
  });
});
