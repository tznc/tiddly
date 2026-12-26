import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadDueCards, saveReview } from "./wiki-cards";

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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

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

describe("wiki-cards: the daily limit on new cards", () => {
  it.each([
    ["America/Los_Angeles", "2026-12-01T15:00", "2026-12-01T17:00"],
    ["Asia/Tokyo", "2026-12-01T08:00", "2026-12-01T10:00"],
  ])("holds for the whole local day in %s", (zone, first, later) => {
    vi.stubEnv("TZ", zone);
    write("Words", Array.from({ length: 21 }, (_, i) => `word ${i} :: meaning`).join("\n"));
    const newCards = (at: string) => loadDueCards(new Date(at)).filter((item) => item.state.phase === "new");
    for (let next = newCards(first)[0]; next; next = newCards(first)[0]) saveReview(next, "easy", new Date(first));
    expect(newCards(later)).toEqual([]);
    expect(newCards("2026-12-02T00:30")).toHaveLength(1);
  });
});
