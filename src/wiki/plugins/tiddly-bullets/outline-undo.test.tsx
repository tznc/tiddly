import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { OutlineView } from "./OutlineView";

const require = createRequire(import.meta.url);
interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string;
  };
}

let tw: Tw;
const lateChangeEvents = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(async () => {
  vi.stubGlobal("window", undefined);
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  vi.stubGlobal("$tw", tw);
  tw.wiki.addTiddler({ title: "Root", list: "[[Call Anna]] Pay" });
  tw.wiki.addTiddler({ title: "Call Anna" });
  tw.wiki.addTiddler({ title: "Pay" });
});
afterEach(async () => {
  cleanup();
  await lateChangeEvents();
  vi.unstubAllGlobals();
});

const line = () => {
  render(<OutlineView rootTitle="Root" />);
  const input = screen.getByDisplayValue("Call Anna");
  fireEvent.focus(input);
  return input;
};

it.each([
  { key: "z", ctrlKey: true },
  { key: "Z", metaKey: true, shiftKey: true },
  { key: "y", ctrlKey: true },
])("stops $key from undoing elsewhere while nothing is typed", (event) => {
  expect(fireEvent.keyDown(line(), event)).toBe(false);
});

const typed = () => {
  const input = line() as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Call Bob" } });
  return input;
};

const press = (input: HTMLInputElement, key: string, more: KeyboardEventInit = {}) =>
  fireEvent.keyDown(input, { key, ctrlKey: true, ...more });

it("undoes the typing in the line once, then does nothing", () => {
  const input = typed();
  expect(press(input, "z")).toBe(false);
  expect(input.value).toBe("Call Anna");
  expect(press(input, "z")).toBe(false);
  expect(input.value).toBe("Call Anna");
});

it.each([{ key: "y" }, { key: "Z", shiftKey: true }])(
  "redoes the typing in the line once with $key, then does nothing",
  ({ key, ...more }) => {
    const input = typed();
    press(input, "z");
    expect(press(input, key, more)).toBe(false);
    expect(input.value).toBe("Call Bob");
    expect(press(input, key, more)).toBe(false);
    expect(input.value).toBe("Call Bob");
  },
);

it.each(["Backspace", "Escape"])("keeps undo in the line after %s", (key) => {
  const input = typed();
  fireEvent.keyDown(input, { key });
  expect(press(input, "z")).toBe(false);
  expect(press(input, "z")).toBe(false);
});

it("keeps undo in the line after a refused name", () => {
  const input = line() as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Pay" } });
  fireEvent.keyDown(input, { key: "Tab" });
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(press(input, "z")).toBe(false);
  expect(input.value).toBe("Call Anna");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(press(input, "z")).toBe(false);
  expect(input.value).toBe("Call Anna");
});

it("uses the physical key on a layout without Latin letters", () => {
  const input = typed();
  expect(press(input, "\u044f", { code: "KeyZ" })).toBe(false);
  expect(input.value).toBe("Call Anna");
  expect(press(input, "\u043d", { code: "KeyY" })).toBe(false);
  expect(input.value).toBe("Call Bob");
});

it("leaves a Latin letter on the Z position alone", () => {
  expect(press(typed(), "w", { code: "KeyZ" })).toBe(true);
});

const menu = (inputType: string) => {
  const body = document.body.appendChild(document.createElement("div"));
  const reached = vi.fn();
  body.addEventListener("beforeinput", reached);
  const event = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
  const allowed = fireEvent(body, event);
  body.remove();
  return { allowed, reached: reached.mock.calls.length > 0 };
};

it("keeps the Edit menu's undo and redo in the focused line", () => {
  const input = typed();
  input.focus();
  expect(menu("historyUndo")).toEqual({ allowed: false, reached: false });
  expect(input.value).toBe("Call Anna");
  expect(menu("historyRedo")).toEqual({ allowed: false, reached: false });
  expect(input.value).toBe("Call Bob");
});

it("leaves the Edit menu's undo alone outside a line", () => {
  typed().blur();
  expect(menu("historyUndo")).toEqual({ allowed: true, reached: true });
});
