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
  tw.wiki.addTiddler({ title: "Root", list: "[[Buy paint]]" });
});
afterEach(async () => {
  cleanup();
  await lateChangeEvents();
  vi.unstubAllGlobals();
});

const toggle = (fields: Record<string, string>, label = "Mark done") => {
  tw.wiki.addTiddler({ title: "Buy paint", ...fields });
  render(<OutlineView rootTitle="Root" />);
  fireEvent.click(screen.getByLabelText(label));
  return tw.wiki.getTiddler("Buy paint")!.fields;
};

it("ticking a task closes it", () => {
  const note = toggle({ todo: "TODO", deadline: "2026-12-28" });
  expect(note).toMatchObject({ todo: "DONE", "outline-done": "yes", deadline: "2026-12-28" });
  expect(note.closed).toBeTruthy();
});

it("unticking a closed task reopens it", () => {
  const note = toggle({ todo: "DONE", "outline-done": "yes", closed: "2026-12-20T09:00" }, "Mark not done");
  expect(note.todo).toBe("TODO");
  expect(note.closed).toBeUndefined();
  expect(note["outline-done"]).toBeFalsy();
});

it("ticking a repeating task moves its date on and leaves it open", async () => {
  const note = toggle({ todo: "TODO", deadline: "2099-01-05 +1w" });
  expect(note).toMatchObject({ todo: "TODO", deadline: "2099-01-12 +1w" });
  expect(note["outline-done"]).toBeFalsy();
  await lateChangeEvents();
  expect(screen.getByLabelText("Mark done")).toHaveProperty("checked", false);
});

it("uses the wiki's own task states", () => {
  tw.wiki.addTiddler({ title: "$:/config/tiddly-org/todo-keywords", text: "NEXT | FINISHED" });
  expect(toggle({ todo: "NEXT" }).todo).toBe("FINISHED");
});

it("gives a plain line no task state", () => {
  const note = toggle({});
  expect(note["outline-done"]).toBe("yes");
  expect(note.todo).toBeUndefined();
});

it("leaves the task state alone when only the fold changes", () => {
  tw.wiki.addTiddler({ title: "Primer" });
  tw.wiki.addTiddler({ title: "Buy paint", todo: "TODO", "outline-done": "yes", list: "Primer" });
  render(<OutlineView rootTitle="Root" />);
  fireEvent.click(screen.getAllByLabelText("Collapse")[0]);
  expect(tw.wiki.getTiddler("Buy paint")!.fields).toMatchObject({ todo: "TODO", "outline-collapsed": "yes" });
});

it("leaves the task state alone while Org is off", () => {
  tw.wiki.addTiddler({ title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-org", text: "yes" });
  expect(toggle({ todo: "TODO" })).toMatchObject({ todo: "TODO", "outline-done": "yes" });
});
