import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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

  it("restores the old words on Escape", () => {
    open();
    const line = type("Some note", 0);
    enter(line);
    fireEvent.keyDown(line, { key: "Escape" });
    expect(line.value).toBe("Book hotel");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["a click on another line", 1, 0, () => act(() => lines()[0].focus())],
    ["ArrowUp", 1, 0, (line: HTMLElement) => fireEvent.keyDown(line, { key: "ArrowUp" })],
    ["ArrowDown", 0, 1, (line: HTMLElement) => fireEvent.keyDown(line, { key: "ArrowDown" })],
  ])("keeps the words and the message after %s", (_, from, to, leave) => {
    open();
    const line = type("Some note", from);
    leave(line);
    expect(document.activeElement).toBe(lines()[to]);
    expect(line.value).toBe("Some note");
    expect(screen.getByRole("alert").textContent).toBe(taken("Some note"));
    expect(list()).toEqual(["Book hotel", "Untitled"]);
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

const made = { "outline-made": "yes" };
const shortcut = { ctrlKey: true, shiftKey: true };
const reload = () => {
  cleanup();
  open();
};
const inTrash = (title: string) =>
  Object.keys(JSON.parse(String(tw.wiki.getTiddler("$:/TiddlyTrash")?.fields.text ?? '{"items":{}}')).items).includes(
    title,
  );

const clear = (index: number, modifier: { ctrlKey?: boolean; shiftKey?: boolean } = {}) =>
  fireEvent.keyDown(type("", index), { key: "Backspace", ...modifier });

describe("removing a line", () => {
  it.each<[string, Record<string, string>]>([
    ["text", { text: "my essay" }],
    ["a journal tag", { text: "dear diary", tags: "Journal" }],
    ["a tag, fields and a note that cites it", { tags: "Reference", price: "9" }],
    ["a card in its tree", {}],
  ])("only unlinks an existing note with %s", (_, fields) => {
    tw.wiki.addTiddler({ title: "Essay", ...fields });
    tw.wiki.addTiddler({ title: "Card", "tree-root": "Essay", "zettel-source": "Essay" });
    for (const modifier of [{}, shortcut]) {
      open();
      fireEvent.keyDown(type("[[Essay]]"), { key: "Tab" });
      reload();
      clear(1, modifier);
      expect(list("Book hotel")).toEqual([]);
      expect(tw.wiki.getTiddler("Essay")).toBeDefined();
      expect(inTrash("Essay")).toBe(false);
      cleanup();
      tw.wiki.addTiddler({ title: "Root", list: "[[Book hotel]] Untitled" });
      tw.wiki.addTiddler({ title: "Untitled" });
    }
  });

  it.each([{}, shortcut])("puts a note the outline made in Trash, after a reload too (%o)", (modifier) => {
    open();
    enter(lines()[0]);
    fireEvent.change(lines()[1], { target: { value: "Anna" } });
    fireEvent.blur(lines()[1]);
    tw.wiki.addTiddler({ ...(tw.wiki.getTiddler("Anna")?.fields as Record<string, string>), text: "hi" });
    reload();
    clear(1, modifier);
    expect(list()).toEqual(["Book hotel", "Untitled"]);
    expect(inTrash("Anna")).toBe(true);
  });

  it("keeps a note the outline made once a line links it by name", () => {
    tw.wiki.addTiddler({ title: "Anna", text: "hi", ...made });
    open();
    fireEvent.blur(type("[[Anna]]"));
    reload();
    clear(1);
    expect(list()).toEqual(["Book hotel"]);
    expect(inTrash("Anna")).toBe(false);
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
    tw.wiki.addTiddler({ title: "Book hotel", ...made });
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

it("keeps the unwritten names in a linked note's list", () => {
  tw.wiki.addTiddler({ title: "Shopping", list: "[[not written yet]] eggs" });
  tw.wiki.addTiddler({ title: "Root", list: "[[Book hotel]] Untitled later" });
  open();
  fireEvent.keyDown(type("[[Shopping]]"), { key: "Tab" });
  fireEvent.keyDown(lines()[1], { key: "Enter", ctrlKey: true });
  expect(list("Shopping")).toEqual(["not written yet", "eggs"]);
  expect(list()).toContain("later");
  enter(lines()[1]);
  fireEvent.keyDown(lines()[2], { key: "Tab" });
  expect(list("Shopping")).toEqual(["Untitled", "not written yet", "eggs"]);
});
