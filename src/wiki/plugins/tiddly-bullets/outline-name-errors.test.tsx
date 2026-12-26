import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OutlineView } from "./OutlineView";

const require = createRequire(import.meta.url);
interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerList(title: string, field: string): string[];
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
  tw.wiki.addTiddler({ title: "Root", list: "[[Book hotel]] Untitled" });
  tw.wiki.addTiddler({ title: "Book hotel" });
  tw.wiki.addTiddler({ title: "Untitled" });
  tw.wiki.addTiddler({
    title: "Some note",
    text: "keep me",
    tags: "trip",
    list: "[[Sub one]]",
  });
  tw.wiki.addTiddler({ title: "Sub one" });
});
afterEach(async () => {
  cleanup();
  await lateChangeEvents();
  vi.unstubAllGlobals();
});

const list = (title = "Root") => tw.wiki.getTiddlerList(title, "list");
const lines = () => screen.getAllByRole<HTMLInputElement>("textbox");
const values = () => lines().map((line) => line.value);

const type = (value: string, index = 1) => {
  const line = lines()[index];
  line.focus();
  fireEvent.change(line, { target: { value } });
  return line;
};
const open = () => render(<OutlineView rootTitle="Root" />);
const enter = (line: HTMLElement) => fireEvent.keyDown(line, { key: "Enter" });
const taken = (name: string) => `“${name}” already exists. Choose another name.`;
const BRACKETS = "A line name cannot contain [[ or ]].";

describe("a refused name", () => {
  it.each(["Some note", "Book hotel"])("keeps focus and says that '%s' is taken", (name) => {
    open();
    const line = type(name);
    enter(line);
    expect(screen.getByRole("alert").textContent).toBe(taken(name));
    expect(line.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(line);
    fireEvent.keyDown(line, { key: "Tab" });
    fireEvent.keyDown(line, { key: "Tab", shiftKey: true });
    enter(line);
    expect(values()).toEqual(["Book hotel", name]);
    expect(list()).toEqual(["Book hotel", "Untitled"]);
    expect(list("Book hotel")).toEqual([]);
  });

  it("clears the message when the name changes", () => {
    open();
    const line = type("Some note");
    enter(line);
    type("Some note 2");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(line.getAttribute("aria-invalid")).toBeNull();
    enter(line);
    expect(list()).toEqual(["Book hotel", "Some note 2", "Untitled 2"]);
  });

  it.each([
    ["Escape", (line: HTMLElement) => fireEvent.keyDown(line, { key: "Escape" })],
    ["blur", (line: HTMLElement) => fireEvent.blur(line)],
  ])("restores the old words on %s", (_, leave) => {
    open();
    const line = type("Some note", 0);
    enter(line);
    leave(line);
    expect(line.value).toBe("Book hotel");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["Call [[Anna]] today", "[[Anna]] and [[Bo]]", "Anna]]", "[[[[Anna]]]]", "[[ ]]"])(
    "refuses the brackets in '%s'",
    (name) => {
      open();
      const line = type(name, 0);
      enter(line);
      expect(screen.getByRole("alert").textContent).toBe(BRACKETS);
      fireEvent.blur(line);
      expect(list()).toEqual(["Book hotel", "Untitled"]);
      expect(tw.wiki.getTiddler("Book hotel")).toBeDefined();
      expect(tw.wiki.getTiddler(name)).toBeUndefined();
    },
  );
});

describe("a line typed as [[name]]", () => {
  it("links an existing note as it is and removes the blank note", () => {
    open();
    const before = tw.wiki.getTiddler("Some note");
    fireEvent.blur(type("[[Some note]]"));
    expect(list()).toEqual(["Book hotel", "Some note"]);
    expect(tw.wiki.getTiddler("Some note")).toBe(before);
    expect(tw.wiki.getTiddler("Untitled")).toBeUndefined();
    expect(values()).toEqual(["Book hotel", "Some note", "Sub one"]);
  });

  it("names a note that does not exist yet without the brackets", () => {
    open();
    fireEvent.blur(type("[[Anna]]"));
    expect(list()).toEqual(["Book hotel", "Anna"]);
    expect(tw.wiki.getTiddler("Anna")).toBeDefined();
  });

  it("adds the next line after the linked one on Enter", () => {
    open();
    enter(type("[[Some note]]", 0));
    expect(list()).toEqual(["Some note", "Untitled 2", "Untitled"]);
    expect(document.activeElement).toBe(lines()[2]);
  });

  it.each(["Book hotel", "Root"])("refuses '%s', which is already in this outline", (name) => {
    open();
    const line = type(`[[${name}]]`);
    enter(line);
    expect(screen.getByRole("alert").textContent).toBe(taken(name));
    expect(list()).toEqual(["Book hotel", "Untitled"]);
  });

  it("refuses a note whose own list holds a line of this outline", () => {
    tw.wiki.addTiddler({ title: "Some note", list: "[[Book hotel]]" });
    open();
    enter(type("[[Some note]]"));
    expect(screen.getByRole("alert").textContent).toBe(taken("Some note"));
  });

  it("keeps the text, tags and sub-lines of the line's old note", () => {
    tw.wiki.addTiddler({
      title: "Untitled",
      text: "draft",
      tags: "idea",
      list: "Child",
    });
    tw.wiki.addTiddler({ title: "Child" });
    open();
    fireEvent.blur(type("[[Some note]]"));
    expect(tw.wiki.getTiddler("Untitled")?.fields).toMatchObject({
      text: "draft",
      tags: ["idea"],
    });
    expect(list()).toEqual(["Book hotel", "Some note"]);
    expect(list("Some note")).toEqual(["Sub one", "Child"]);
    expect(values()).toEqual(["Book hotel", "Some note", "Sub one", "Child"]);
  });

  it("moves the sub-lines and removes a blank note that had only those", () => {
    tw.wiki.addTiddler({ title: "Untitled", list: "Child" });
    tw.wiki.addTiddler({ title: "Child" });
    open();
    fireEvent.blur(type("[[Some note]]"));
    expect(tw.wiki.getTiddler("Untitled")).toBeUndefined();
    expect(list("Some note")).toEqual(["Sub one", "Child"]);
  });

  it("keeps a named note that the line leaves", () => {
    open();
    fireEvent.blur(type("[[Some note]]", 0));
    expect(tw.wiki.getTiddler("Book hotel")).toBeDefined();
    expect(list()).toEqual(["Some note", "Untitled"]);
  });
});

const inTrash = (title: string) =>
  Object.keys(JSON.parse(String(tw.wiki.getTiddler("$:/TiddlyTrash")?.fields.text ?? '{"items":{}}')).items).includes(
    title,
  );

const clear = (index: number, modifier: { ctrlKey?: boolean; shiftKey?: boolean } = {}) =>
  fireEvent.keyDown(type("", index), { key: "Backspace", ...modifier });

describe("removing a line", () => {
  it.each<[string, Record<string, string>]>([
    ["a custom field", { price: "90" }],
    ["a card in its tree", {}],
  ])("puts a linked note with only %s in Trash", (what, fields) => {
    tw.wiki.addTiddler({ title: "Anna", ...fields });
    if (what === "a card in its tree") tw.wiki.addTiddler({ title: "Card", "tree-root": "Anna" });
    open();
    fireEvent.blur(type("[[Anna]]"));
    clear(1);
    expect(list()).toEqual(["Book hotel"]);
    expect(inTrash("Anna")).toBe(true);
  });

  const elsewhere: [string, Record<string, string>][] = [
    ["listed in another outline", { title: "Other", list: "[[Book hotel]]" }],
    ["linked from a note", { title: "Other", text: "see [[Book hotel]]" }],
    ["used as a tag", { title: "Other", tags: "[[Book hotel]]" }],
  ];

  it.each(elsewhere)("keeps a note that is %s", (_, other) => {
    tw.wiki.addTiddler({ title: "Book hotel", text: "near the station" });
    tw.wiki.addTiddler(other);
    open();
    clear(0);
    expect(list()).toEqual(["Untitled"]);
    expect(tw.wiki.getTiddler("Book hotel")).toBeDefined();
    expect(inTrash("Book hotel")).toBe(false);
  });

  it.each(elsewhere)("keeps a blank note that is %s on the delete shortcut", (_, other) => {
    tw.wiki.addTiddler(other);
    open();
    fireEvent.keyDown(lines()[0], { key: "Backspace", ctrlKey: true, shiftKey: true });
    expect(list()).toEqual(["Untitled"]);
    expect(tw.wiki.getTiddler("Book hotel")).toBeDefined();
    expect(inTrash("Book hotel")).toBe(false);
  });

  it("removes a blank note that only the story list names", () => {
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "[[Book hotel]]" });
    open();
    clear(0);
    expect(tw.wiki.getTiddler("Book hotel")).toBeUndefined();
  });

  it("keeps an unnamed note used elsewhere when its line becomes a link", () => {
    tw.wiki.addTiddler({ title: "Other", list: "Untitled" });
    open();
    fireEvent.blur(type("[[Some note]]"));
    expect(tw.wiki.getTiddler("Untitled")).toBeDefined();
  });
});

it("leaves a named note its sub-lines when the line becomes a link", () => {
  tw.wiki.addTiddler({ title: "Book hotel", list: "Pay" });
  tw.wiki.addTiddler({ title: "Pay" });
  open();
  fireEvent.blur(type("[[Some note]]", 0));
  expect(list()).toEqual(["Some note", "Untitled"]);
  expect(list("Book hotel")).toEqual(["Pay"]);
  expect(list("Some note")).toEqual(["Sub one"]);
  expect(values()).toEqual(["Some note", "Sub one", ""]);
});
