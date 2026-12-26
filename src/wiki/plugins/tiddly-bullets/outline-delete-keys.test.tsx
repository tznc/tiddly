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
  tw.wiki.addTiddler({ title: "Call Anna", "outline-made": "yes" });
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

it.each([{ ctrlKey: true }, { metaKey: true }])("deletes the line with $0 and Shift", (mod) => {
  fireEvent.keyDown(line(), { key: "Backspace", shiftKey: true, ...mod });
  expect(tw.wiki.getTiddler("Call Anna")).toBeUndefined();
  expect(tw.wiki.getTiddlerText("$:/TiddlyTrash")).toContain("Call Anna");
});

it.each([{ ctrlKey: true }, { metaKey: true }])("leaves Backspace with $0 to the system", (mod) => {
  const input = line();
  expect(fireEvent.keyDown(input, { key: "Backspace", ...mod })).toBe(true);
  fireEvent.change(input, { target: { value: "" } });
  expect(fireEvent.keyDown(input, { key: "Backspace", ...mod })).toBe(true);
  expect(tw.wiki.getTiddler("Call Anna")).toBeDefined();
});

it("still removes an empty line with plain Backspace", () => {
  const input = line();
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.keyDown(input, { key: "Backspace" });
  expect(tw.wiki.getTiddler("Call Anna")).toBeUndefined();
});
