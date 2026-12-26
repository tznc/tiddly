import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { countDeckCards, loadDueCards, saveReview } from "./wiki-cards";

type Fields = Record<string, unknown>;

const notes = new Map<string, Fields>();
const NOW = new Date("2026-12-01T10:00:00.000Z");

beforeEach(() => {
  notes.clear();
  vi.stubGlobal("$tw", {
    Tiddler: class {
      fields: Fields;
      constructor(...parts: ({ fields?: Fields } | Fields | undefined)[]) {
        this.fields = Object.assign({}, ...parts.map((part) => part?.fields ?? part));
      }
    },
    wiki: {
      filterTiddlers: (filter: string) =>
        [...notes.keys()].filter((title) =>
          filter.startsWith("[prefix[") ? title.startsWith(filter.slice(8, -2)) : !title.startsWith("$:/"),
        ),
      getTiddler: (title: string) => {
        const fields = notes.get(title);
        return fields && { fields };
      },
      getTiddlerText: (title: string, fallback = "") => (notes.get(title)?.text as string) ?? fallback,
      addTiddler: ({ fields }: { fields: Fields }) => notes.set(fields.title as string, fields),
    },
    rootWidget: { dispatchEvent: () => {} },
  });
});

afterEach(() => vi.unstubAllGlobals());

const write = (title: string, text: string) => notes.set(title, { title, text });
const marked = (title: string) => String(notes.get(title)?.text).replace(/srs:[0-9a-z]+/g, "srs:ID");

describe("wiki-cards: grading a card whose note changed after the queue was loaded", () => {
  it("marks the card's current line", () => {
    write("Trip", "Hotel :: Ritz");
    const [item] = loadDueCards(NOW);
    write("Trip", "Flight is on Friday\nHotel :: Ritz, Paris");
    expect(saveReview(item!, "good", NOW)).toBe(true);
    expect(marked("Trip")).toBe("Flight is on Friday\nHotel :: Ritz, Paris <!--srs:ID-->");
  });

  it.each([
    ["the card was rewritten", () => write("Trip", "Which hotel? :: Ritz")],
    ["the card was removed", () => write("Trip", "Flight is on Friday")],
    ["the note was renamed", () => (notes.delete("Trip"), write("Travel", "Hotel :: Ritz"))],
  ])("saves nothing when %s", (_name, change) => {
    write("Trip", "Hotel :: Ritz");
    const [item] = loadDueCards(NOW);
    change();
    const before = structuredClone([...notes]);
    expect(saveReview(item!, "good", NOW)).toBe(false);
    expect([...notes]).toEqual(before);
  });
});

describe("wiki-cards: reading the text of notes", () => {
  it("reads a note again only after TiddlyWiki replaces its changed fields", () => {
    const reads = new Set<string>();
    const writeCounted = (title: string, text: string) =>
      notes.set(title, {
        title,
        get text() {
          reads.add(title);
          return text;
        },
      });
    writeCounted("Trip", "Hotel :: Ritz");
    writeCounted("Diary", "No cards here");
    expect(loadDueCards(NOW)).toHaveLength(1);
    expect([...reads]).toEqual(["Trip", "Diary"]);

    reads.clear();
    expect(loadDueCards(NOW)).toHaveLength(1);
    expect(countDeckCards("[all[tiddlers]]")).toEqual({ cards: 1, notes: 1 });
    expect([...reads]).toEqual([]);

    writeCounted("Diary", "Flight :: Friday");
    expect(loadDueCards(NOW)).toHaveLength(2);
    expect([...reads]).toEqual(["Diary"]);
  });
});
