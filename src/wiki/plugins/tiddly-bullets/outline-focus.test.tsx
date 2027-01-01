import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { OutlineView } from "./OutlineView";

const require = createRequire(import.meta.url);
interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    deleteTiddler(title: string): void;
    renameTiddler(from: string, to: string): void;
    getTiddlerText(title: string, fallback?: string): string;
  };
}

let tw: Tw;
const lateChangeEvents = () => act(() => new Promise((resolve) => setTimeout(resolve)));
const note = async (fields: Record<string, string>) => {
  tw.wiki.addTiddler(fields);
  await lateChangeEvents();
};

beforeEach(async () => {
  vi.stubGlobal("window", undefined);
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  vi.stubGlobal("$tw", tw);
  tw.wiki.addTiddler({ title: "Root", list: "a b c d e" });
  for (const title of ["a", "b", "c", "d", "e"]) tw.wiki.addTiddler({ title });
});
afterEach(async () => {
  cleanup();
  await lateChangeEvents();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const line = (name: string) => document.querySelector<HTMLInputElement>(`[data-bullet-id="${name}"]`)!;

const keysThatMayDoNothing = [
  ["Shift+Tab on a top line", "a", { key: "Tab", shiftKey: true }],
  ["Tab on the first line", "a", { key: "Tab" }],
  ["Alt+Up on the first line", "a", { key: "ArrowUp", altKey: true }],
  ["Alt+Down on the last line", "e", { key: "ArrowDown", altKey: true }],
] as const;

it.each(keysThatMayDoNothing)("keeps the focus on the line in use after %s", async (_name, start, key) => {
  render(<OutlineView rootTitle="Root" />);
  await lateChangeEvents();
  act(() => line(start).focus());
  fireEvent.keyDown(line(start), key);
  await lateChangeEvents();
  expect(document.activeElement).toBe(line(start));

  act(() => line("c").focus());
  await note({ title: "b", done: "yes" });
  await note({ title: "Root", list: "a b c d e f" });
  expect(document.activeElement).toBe(line("c"));
});

it("keeps the focus on a line that Shift+Tab only renames", async () => {
  render(<OutlineView rootTitle="Root" />);
  await lateChangeEvents();
  act(() => line("a").focus());
  fireEvent.change(line("a"), { target: { value: "a new" } });
  fireEvent.keyDown(line("a"), { key: "Tab", shiftKey: true });
  await lateChangeEvents();
  expect(document.activeElement).toBe(line("a new"));
});
