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

it("keeps the line's own undo once something is typed", () => {
  const input = line();
  fireEvent.change(input, { target: { value: "Call Bob" } });
  expect(fireEvent.keyDown(input, { key: "z", ctrlKey: true })).toBe(true);
});

it("keeps redo after everything typed is undone", () => {
  const input = line();
  fireEvent.change(input, { target: { value: "Call Bob" } });
  fireEvent.change(input, { target: { value: "Call Anna" } });
  expect(fireEvent.keyDown(input, { key: "z", ctrlKey: true, shiftKey: true })).toBe(true);
});

it("stops undo again after the line is focused anew", () => {
  const input = line();
  fireEvent.change(input, { target: { value: "Call Bob" } });
  fireEvent.change(input, { target: { value: "Call Anna" } });
  fireEvent.blur(input);
  fireEvent.focus(input);
  expect(fireEvent.keyDown(input, { key: "z", ctrlKey: true })).toBe(false);
});
