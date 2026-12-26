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
    relinkTiddler(from: string, to: string, options: Record<string, boolean>): void;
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
  tw.wiki.addTiddler({ title: "Root", list: "[[Book hotel]]" });
  tw.wiki.addTiddler({ title: "Book hotel", text: "near the station", tags: "trip", price: "90" });
  tw.wiki.addTiddler({ title: "Outside", text: "see [[Book hotel]]" });
});
afterEach(async () => {
  cleanup();
  await lateChangeEvents();
  vi.unstubAllGlobals();
});

const retype = (from: string, to: string) => {
  render(<OutlineView rootTitle="Root" />);
  const line = screen.getByDisplayValue(from);
  fireEvent.focus(line);
  fireEvent.change(line, { target: { value: to } });
  return line;
};

const trash = () => JSON.parse(tw.wiki.getTiddlerText("$:/TiddlyTrash") || '{"items":{}}').items;

it("renames the line's note and keeps what is in it", () => {
  const relink = vi.spyOn(tw.wiki, "relinkTiddler");
  fireEvent.blur(retype("Book hotel", "Book hotel Lisbon"));
  expect(relink.mock.calls[0].slice(0, 2)).toEqual(["Book hotel", "Book hotel Lisbon"]);
  const note = tw.wiki.getTiddler("Book hotel Lisbon")?.fields;
  expect(note).toMatchObject({ text: "near the station", tags: ["trip"], price: "90" });
  expect(tw.wiki.getTiddler("Book hotel")).toBeUndefined();
  expect(tw.wiki.getTiddler("Root")?.fields.list).toEqual(["Book hotel Lisbon"]);
});

it("changes nothing when the name is taken", () => {
  const line = retype("Book hotel", "Outside");
  fireEvent.blur(line);
  expect(line).toHaveProperty("value", "Book hotel");
  expect(tw.wiki.getTiddlerText("Book hotel")).toBe("near the station");
  expect(tw.wiki.getTiddlerText("Outside")).toBe("see [[Book hotel]]");
  expect(tw.wiki.getTiddler("Root")?.fields.list).toEqual(["Book hotel"]);
});

it("puts an emptied line's note in Trash", () => {
  fireEvent.keyDown(retype("Book hotel", ""), { key: "Backspace" });
  expect(tw.wiki.getTiddler("Book hotel")).toBeUndefined();
  expect(trash()["Book hotel"].fields.text).toBe("near the station");
});

it("hard-deletes an emptied line that has nothing in it", () => {
  tw.wiki.addTiddler({ title: "Book hotel" });
  fireEvent.keyDown(retype("Book hotel", ""), { key: "Backspace" });
  expect(tw.wiki.getTiddler("Book hotel")).toBeUndefined();
  expect(trash()).toEqual({});
});
