import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";

import { parseTid } from "../../../build/first-party-packs";
import {
  createNote,
  listNoteTypes,
  NOTE_TYPE_TAG,
  noteTypeOf,
  type NoteTypeTw,
  type NoteTypeWidget,
} from "./note-types";
import { readUnwrittenNote, type UnwrittenNoteTw } from "../unwritten-note";

const require = createRequire(import.meta.url);
const TEMPLATE_DIR = "src/wiki/template/tiddlers";
const NOW = new Date(2026, 11, 23, 9, 5);

type Tw = NoteTypeTw &
  UnwrittenNoteTw & {
    boot: { argv: string[]; boot(done: () => void): void };
    rootWidget: NoteTypeWidget & {
      addEventListener(type: string, listener: (event: Record<string, unknown>) => void): void;
    };
    wiki: { addTiddler(fields: Record<string, unknown>): void; deleteTiddler(title: string): void };
  };

let tw: Tw;
const fields = (title: string) => tw.wiki.getTiddler(title)?.fields;
const advertise = (title: string, entry: Record<string, string>) =>
  tw.wiki.addTiddler({ title, tags: NOTE_TYPE_TAG, ...entry });
const named = (name: string) => {
  const type = listNoteTypes(tw.wiki).find((entry) => entry.name === name);
  if (!type) throw new Error(`no note type named ${name}`);
  return type;
};
const create = (name: string) => createNote(tw, tw.rootWidget, named(name), NOW);

beforeEach(async () => {
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

/** @vitest-environment node (boots real TiddlyWiki) */
describe("listNoteTypes", () => {
  it("lists Note first, then advertised kinds by order and name", () => {
    advertise("b", { caption: "Recipe", order: "5" });
    advertise("a", { caption: "Zebra" });
    advertise("c", { caption: "Apple" });
    advertise("d", { caption: "Early", order: "-10" });
    expect(listNoteTypes(tw.wiki).map((type) => type.name)).toEqual(["Note", "Early", "Recipe", "Apple", "Zebra"]);
  });

  it("follows tiddlers as they come and go", () => {
    advertise("a", { caption: "Recipe" });
    expect(listNoteTypes(tw.wiki)).toHaveLength(2);
    tw.wiki.deleteTiddler("a");
    expect(listNoteTypes(tw.wiki)).toHaveLength(1);
  });

  it("skips an entry with no name and a draft", () => {
    advertise("a", { caption: "  " });
    advertise("b", {});
    advertise("c", { caption: "Draft", "draft.of": "x" });
    expect(listNoteTypes(tw.wiki).map((type) => type.name)).toEqual(["Note"]);
  });

  it("cuts long text and flattens line breaks and direction marks", () => {
    advertise("a", { caption: `Re\u202ecipe\n${"x".repeat(500)}`, description: "y".repeat(5000), order: "soon" });
    const type = listNoteTypes(tw.wiki)[1];
    expect(type.name).toMatch(/^Re cipe x+…$/);
    expect(type.name.length).toBe(40);
    expect(type.description.length).toBe(100);
  });

  it("labels the palette command", () => {
    advertise("a", { caption: "Recipe" });
    advertise("b", { caption: "PDF note" });
    advertise("c", { caption: "Journal entry", command: "New journal" });
    expect(listNoteTypes(tw.wiki).map((type) => type.command)).toEqual([
      "New note",
      "New journal",
      "New PDF note",
      "New recipe",
    ]);
  });
});

describe("createNote", () => {
  it("creates a tiddler from the new-* fields, with dates in the title", () => {
    advertise("a", {
      caption: "Meeting",
      "new-title": "Team meeting {YYYY-0MM-0DD}",
      "new-tags": "Meeting [[Big Plans]]",
      "new-text": "! Agenda",
      "new-status": "open",
    });
    expect(create("Meeting")).toBe("Team meeting 2026-12-23");
    expect(fields("Team meeting 2026-12-23")).toMatchObject({
      tags: ["Meeting", "Big Plans"],
      text: "! Agenda",
      status: "open",
    });
    expect(fields("Team meeting 2026-12-23")).toHaveProperty("created");
    expect(fields("Team meeting 2026-12-23")).toHaveProperty("modified");
  });

  it("leaves a note without a new-title unnamed, and never reopens it as a plain note", () => {
    advertise("a", { caption: "Recipe", "new-tags": "Recipe" });
    advertise("b", { caption: "Memo", "new-type": "text/x-markdown" });
    expect(create("Recipe")).toBe("Untitled");
    expect(create("Memo")).toBe("Untitled 2");
    expect(create("Note")).toBe("Untitled 3");
  });

  it("never overwrites: a taken title gets a number, shadow titles count as taken", () => {
    advertise("a", { caption: "Recipe", "new-title": "Recipe" });
    tw.wiki.addTiddler({ title: "Recipe", text: "mine" });
    expect(create("Recipe")).toBe("Recipe 2");
    expect(create("Recipe")).toBe("Recipe 3");
    expect(fields("Recipe")?.text).toBe("mine");
  });

  it("reopens the existing tiddler when the kind asks for that", () => {
    advertise("a", { caption: "Diary", "if-exists": "open" });
    tw.wiki.addTiddler({ title: "Diary", text: "mine" });
    expect(create("Diary")).toBe("Diary");
    expect(fields("Diary")?.text).toBe("mine");
  });

  it("reopens a blank Untitled for a plain note, and never one that holds something", () => {
    expect(create("Note")).toBe("Untitled");
    expect(create("Note")).toBe("Untitled");
    tw.wiki.addTiddler({ title: "Untitled", text: "mine" });
    expect(create("Note")).toBe("Untitled 2");
    expect(create("Note")).toBe("Untitled 2");
    tw.wiki.addTiddler({ title: "Untitled 2", text: " ", tags: "Idea" });
    expect(create("Note")).toBe("Untitled 3");
    const listedBeforeItsTextLoads = { title: "Untitled 3" };
    tw.wiki.addTiddler(listedBeforeItsTextLoads);
    expect(create("Note")).toBe("Untitled 4");
    expect(fields("Untitled")?.text).toBe("mine");
  });

  it("does not create system tiddlers, drafts or modules", () => {
    advertise("a", { caption: "Evil", "new-title": "$:/core", "new-draft.of": "x", "new-module-type": "startup" });
    advertise("b", { caption: "$:/StoryList" });
    advertise("c", { caption: "Links", "new-title": "a [[b]] | {{c}}" });
    expect(create("Evil")).toBe("Untitled");
    expect(fields("Untitled")).not.toHaveProperty("module-type");
    expect(fields("Untitled")).not.toHaveProperty(["draft.of"]);
    expect(create("$:/StoryList")).toBe("Untitled 2");
    expect(create("Links")).toBe("a b c");
  });

  it("runs actions only when the kind is picked, and passes them a free title", () => {
    tw.wiki.addTiddler({ title: "Scan", text: "mine" });
    advertise("a", {
      caption: "Scan",
      "new-title": "Scan",
      text: "<$action-createtiddler $basetitle=<<noteTitle>> text='scanned'/>",
    });
    listNoteTypes(tw.wiki);
    expect(fields("Scan 2")).toBeUndefined();
    expect(create("Scan")).toBeNull();
    expect(fields("Scan 2")?.text).toBe("scanned");
  });
});

describe("noteTypeOf", () => {
  const kindOf = (fields: Record<string, unknown>) => {
    tw.wiki.addTiddler({ title: "N", ...fields });
    return noteTypeOf(listNoteTypes(tw.wiki), tw.wiki.getTiddler("N")?.fields ?? {})?.name;
  };

  it("knows a note by all of its kind's tags, or by a content type that is not text", () => {
    advertise("a", { caption: "Recipe", "new-tags": "Food [[To cook]]", "new-type": "text/vnd.tiddlywiki" });
    advertise("b", { caption: "Sketch", "new-type": "application/x-sketch" });
    advertise("c", { caption: "Memo", "new-type": "text/x-markdown" });
    expect(kindOf({ tags: "[[To cook]] Food Dinner" })).toBe("Recipe");
    expect(kindOf({ tags: "Food" })).toBeUndefined();
    expect(kindOf({ type: "application/x-sketch" })).toBe("Sketch");
    expect(kindOf({ type: "text/x-markdown" })).toBeUndefined();
    expect(kindOf({})).toBeUndefined();
  });
});

describe("built-in note types", () => {
  beforeEach(() => {
    for (const file of readdirSync(TEMPLATE_DIR).filter((name) => name.includes("_note-types_"))) {
      tw.wiki.addTiddler(parseTid(readFileSync(`${TEMPLATE_DIR}/${file}`, "utf8")));
    }
  });

  it("gives a new canvas no title that Trash or drawn links still use", () => {
    const text = '<div class="tiddly-canvas-links" data-canvas="Untitled">[[A]]</div>';
    tw.wiki.addTiddler({ title: "Plan", text });
    const items = { "Untitled 2": { fields: { title: "Untitled 2" }, trashedAt: "2026-01-01" } };
    tw.wiki.addTiddler({ title: "$:/TiddlyTrash", text: JSON.stringify({ version: 1, items }) });
    expect(create("Canvas")).toBe("Untitled 3");
    expect(create("Tree")).not.toBe("Untitled 3");
  });

  it("offers each kind with a description and an icon", () => {
    const types = listNoteTypes(tw.wiki);
    expect(types.map((type) => type.name)).toEqual([
      "Note",
      "Journal entry",
      "Event",
      "Reminder",
      "Zettel",
      "Org note",
      "Drawing",
      "Tree",
      "Canvas",
      "Dashboard",
      "Workflow",
    ]);
    for (const type of types) {
      expect(type.description, type.name).not.toBe("");
      expect(type.icon, type.name).not.toBe("");
    }
  });

  it("prepares today's journal entry from the journal settings, and never replaces a written one", () => {
    tw.wiki.addTiddler({ title: "$:/config/NewJournal/Title", text: "YYYY-0MM-0DD" });
    tw.wiki.addTiddler({ title: "$:/config/NewJournal/Tags", text: "Journal", tags: "[[Daily log]]" });
    const today = tw.utils.formatDateString(new Date(), "YYYY-0MM-0DD");
    tw.wiki.addTiddler({ title: "$:/config/NewJournal/Text", text: 'Mood: "fine"' });
    create("Journal entry");
    expect(fields(today)).toBeUndefined();
    const unwritten = readUnwrittenNote(tw.wiki, today);
    expect(unwritten).toEqual({
      title: today,
      text: 'Mood: "fine"',
      tags: "Journal [[Daily log]]",
      type: "text/vnd.tiddlywiki",
    });
    tw.wiki.addTiddler({ title: today, text: "dear diary" });
    create("Journal entry");
    expect(fields(today)?.text).toBe("dear diary");
    expect(fields(`${today} 1`)).toBeUndefined();
  });

  it("creates an empty Org note and opens its source editor", () => {
    const events: [string, unknown][] = [];
    tw.rootWidget.addEventListener("tm-navigate", (event) => events.push(["navigate", event.navigateTo]));
    tw.rootWidget.addEventListener("tm-edit-tiddler", (event) => events.push(["edit", event.param]));
    expect(named("Org note").focus).toBe("text");
    expect(create("Org note")).toBeNull();
    expect(fields("Untitled")).toMatchObject({ type: "text/x-org", text: "" });
    expect(fields("Untitled")?.created).toBeDefined();
    expect(events).toEqual([
      ["navigate", "Untitled"],
      ["edit", "Untitled"],
    ]);
  });

  it("creates an empty drawing and an empty canvas", () => {
    expect(create("Drawing")).toBe("Untitled");
    expect(fields("Untitled")?.type).toBe("application/vnd.excalidraw+json");
    expect(JSON.parse(String(fields("Untitled")?.text)).elements).toEqual([]);
    expect(create("Canvas")).toBe("Untitled 2");
    expect(fields("Untitled 2")).toMatchObject({ tags: ["$:/tags/Canvas"], type: "application/json", text: "{}" });
  });
});
