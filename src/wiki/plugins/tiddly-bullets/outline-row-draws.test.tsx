import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { OutlineView, UNNAMED } from "./OutlineView";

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
const row = (name: string) => line(name).closest<HTMLElement>("[data-bullet-row]")!;
const press = async (name: string, key: string, modifier = {}) => {
  fireEvent.focus(line(name));
  fireEvent.keyDown(line(name), { key, ...modifier });
  await lateChangeEvents();
};

async function open() {
  render(<OutlineView rootTitle="Root" />);
  await lateChangeEvents();
  const spy = vi.spyOn(UNNAMED, "test");
  return () => {
    const drawn = [...new Set(spy.mock.calls.map(([id]) => id))].sort();
    spy.mockClear();
    return drawn;
  };
}

it.each<[string, string, object, string[]]>([
  ["Enter", "Enter", {}, ["Untitled"]],
  ["Tab", "Tab", {}, ["b", "c"]],
  ["Mod+Enter", "Enter", { ctrlKey: true }, ["c"]],
  ["move up", "ArrowUp", { altKey: true }, []],
])("draws only the lines that %s changes", async (_, key, modifier, expected) => {
  const drawn = await open();
  await press("c", key, modifier);
  expect(drawn()).toEqual(expected);
});

it("draws only the new line and the old one when a typed name is followed by Enter", async () => {
  const drawn = await open();
  fireEvent.focus(line("c"));
  fireEvent.change(line("c"), { target: { value: "milk" } });
  drawn();
  fireEvent.keyDown(line("c"), { key: "Enter" });
  await lateChangeEvents();
  expect(drawn()).toEqual(["Untitled", "milk"]);
});

it("reads the task states once for each draw, however many lines there are", async () => {
  await open();
  const read = vi.spyOn(tw.wiki, "getTiddlerText");
  await press("c", "Enter");
  const reads = read.mock.calls.filter(([title]) => title === "$:/config/tiddly-org/todo-keywords");
  expect(reads.length).toBeLessThanOrEqual(2);
});

it("redraws a line for what changes outside it", async () => {
  await note({ title: "a", list: "b" });
  await note({ title: "Root", list: "a c d e" });
  const drawn = await open();

  await note({ title: "b", todo: "TODO" });
  expect(row("a").textContent).toContain("[0/1]");
  await note({ title: "b", todo: "DONE", "outline-done": "yes" });
  expect(row("a").textContent).toContain("[1/1]");
  expect(line("b").className).toContain("line-through");
  expect(screen.getAllByLabelText("Mark not done")).toHaveLength(1);

  await note({ title: "c", text: "- [x] one\n- [ ] two" });
  expect(row("c").textContent).toContain("[1/2]");

  drawn();
  await note({ title: "c", text: "- [x] one\n- [x] two" });
  expect(row("c").textContent).toContain("[2/2]");
  expect(drawn()).toEqual(["c"]);

  await note({ title: "$:/config/tiddly-org/todo-keywords", text: "NEXT | DONE" });
  await note({ title: "b", todo: "NEXT" });
  expect(row("a").textContent).toContain("[0/1]");

  await note({ title: "a", list: "b", "outline-collapsed": "yes" });
  expect(line("b")).toBeNull();
  expect(row("a").querySelector('[aria-label="Expand"]')).not.toBeNull();

  await note({ title: "a", list: "b" });
  tw.wiki.renameTiddler("b", "bee");
  await lateChangeEvents();
  expect(line("bee")).not.toBeNull();
  expect(row("a").textContent).toContain("[0/1]");
  tw.wiki.deleteTiddler("bee");
  await lateChangeEvents();
  expect(row("a").textContent).not.toContain("[");
  expect(row("a").querySelector("button")!.className).toContain("invisible");
});

it("keeps the words typed on a line while another line changes", async () => {
  await open();
  fireEvent.focus(line("c"));
  fireEvent.change(line("c"), { target: { value: "half a sent" } });
  await note({ title: "d", text: "- [ ] from outside" });
  await note({ title: "Root", list: "a c b d e" });
  expect(line("c").value).toBe("half a sent");
  fireEvent.blur(line("c"));
  await lateChangeEvents();
  expect(line("half a sent")).not.toBeNull();
});
