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
  tw.wiki.addTiddler({ title: "Root", list: "Untitled" });
  tw.wiki.addTiddler({ title: "Untitled" });
});
afterEach(async () => {
  cleanup();
  await lateChangeEvents();
  vi.unstubAllGlobals();
});

const type = (line: HTMLElement, value: string) => {
  fireEvent.focus(line);
  fireEvent.change(line, { target: { value } });
};
const values = () => screen.getAllByRole<HTMLInputElement>("textbox").map((line) => line.value);

it("starts a new line empty after Enter", () => {
  render(<OutlineView rootTitle="Root" />);
  const [first] = screen.getAllByRole("textbox");
  type(first, "Book return");
  fireEvent.keyDown(first, { key: "Enter" });
  expect(values()).toEqual(["Book return", ""]);
  expect(tw.wiki.getTiddler("Root")?.fields.list).toEqual(["Book return", "Untitled 2"]);
});

it("keeps a typed name that is the next free 'Untitled' name", () => {
  render(<OutlineView rootTitle="Root" />);
  const [first] = screen.getAllByRole("textbox");
  type(first, "Untitled 2");
  fireEvent.keyDown(first, { key: "Enter" });
  expect(tw.wiki.getTiddler("Root")?.fields.list).toEqual(["Untitled 2", "Untitled 3"]);
});

it.each<[string, Record<string, string>]>([
  ["text", { text: "keep me" }],
  ["a custom field", { price: "90" }],
  ["a card in its tree", {}],
])("keeps an unnamed line whose note has %s on Backspace", (what, fields) => {
  tw.wiki.addTiddler({ title: "Untitled", ...fields });
  if (what === "a card in its tree") tw.wiki.addTiddler({ title: "Card", "tree-root": "Untitled" });
  render(<OutlineView rootTitle="Root" />);
  const line = screen.getByRole("textbox");
  fireEvent.focus(line);
  fireEvent.keyDown(line, { key: "Backspace" });
  expect(values()).toEqual([""]);
  expect(tw.wiki.getTiddler("Untitled")).toBeDefined();
  expect(tw.wiki.getTiddler("Root")?.fields.list).toEqual(["Untitled"]);
});

it("removes a blank unnamed line on Backspace", () => {
  render(<OutlineView rootTitle="Root" />);
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Backspace" });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(tw.wiki.getTiddler("Untitled")).toBeUndefined();
});

it.each([{}, { ctrlKey: true }, { metaKey: true }])("never removes a line on key repeat (%o)", (modifier) => {
  render(<OutlineView rootTitle="Root" />);
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Backspace", repeat: true, ...modifier });
  expect(values()).toEqual([""]);
  expect(tw.wiki.getTiddler("Untitled")).toBeDefined();
});
