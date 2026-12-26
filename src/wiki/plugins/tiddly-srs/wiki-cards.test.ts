import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadDueCards, saveReview } from "./wiki-cards";

declare const $tw: object;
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
        [...notes.keys()].filter((title) => {
          if (filter.startsWith("[prefix[")) return title.startsWith(filter.slice(8, -2));
          return !title.startsWith("$:/") && !(filter.includes("!has[draft.of]") && notes.get(title)?.["draft.of"]);
        }),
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

describe("wiki-cards: the first grade from a note", () => {
  const LINES = "alpha :: one\n{{c1::two}} and {{c2::three}}\n; four\n: five\nalpha :: one";

  it("marks every card line at once, and only the graded card counts as reviewed", () => {
    write("Trip", LINES);
    const [item] = loadDueCards(NOW);
    const before = loadDueCards(NOW).map(({ card }) => card.question);
    expect(saveReview(item!, "easy", NOW)).toBe(true);
    const text = notes.get("Trip")?.text as string;
    expect(marked("Trip")).toBe(
      "alpha :: one <!--srs:ID-->\n{{c1::two}} and {{c2::three}} <!--srs:ID-->\n; four <!--srs:ID-->\n: five\nalpha :: one <!--srs:ID-->",
    );
    const queue = loadDueCards(NOW);
    expect(queue.map(({ card }) => card.question)).toEqual(before.slice(1));
    expect(queue.every(({ state }) => state.phase === "new")).toBe(true);
    queue.forEach((next) => expect(saveReview(next, "easy", NOW)).toBe(true));
    expect(notes.get("Trip")?.text).toBe(text);
    expect(loadDueCards(NOW)).toEqual([]);
  });

  it.each([
    ["wikitext", "<!-- beta :: two <!--srs:ID--> -->"],
    ["text/x-markdown", "```\nbeta :: two <!--srs:ID-->\n```"],
    ["text/x-markdown", "    beta :: two <!--srs:ID-->"],
    ["wikitext", "! beta :: two <!--srs:ID-->"],
  ])("drops a card that was not reviewed once its line is hidden (%s %#)", (type, hidden) => {
    notes.set("Trip", { title: "Trip", text: "alpha :: one\n\nbeta :: two", type: type === "wikitext" ? "" : type });
    saveReview(loadDueCards(NOW)[0]!, "easy", NOW);
    const [, id] = /beta :: two <!--srs:(\w+)-->/.exec(notes.get("Trip")?.text as string)!;
    notes.get("Trip")!.text = hidden.replace("ID", id!);
    expect(loadDueCards(NOW)).toEqual([]);
  });

  it.each([
    ["removed", "alpha :: one"],
    ["rewritten", "gamma :: two <!--srs:ID-->"],
  ])("saves nothing for a new card that was %s after the queue was loaded", (_name, text) => {
    write("Trip", "alpha :: one\nbeta :: two");
    saveReview(loadDueCards(NOW)[0]!, "easy", NOW);
    const [item] = loadDueCards(NOW);
    const [, id] = /beta :: two <!--srs:(\w+)-->/.exec(notes.get("Trip")?.text as string)!;
    notes.get("Trip")!.text = text.replace("ID", id!);
    const before = structuredClone([...notes]);
    expect(saveReview(item!, "good", NOW)).toBe(false);
    expect([...notes]).toEqual(before);
  });

  it("writes each marked note without waiting for the adaptor, also while a flush runs", async () => {
    write("One", "alpha :: one");
    write("Two", "beta :: two");
    let queued: (() => void)[] = [];
    let running: Promise<void> | undefined;
    const disk: unknown[] = [];
    const saveTiddler = ({ fields }: { fields: Fields }, done: (error: null) => void) => {
      queued.push(() => {
        disk.push(fields.text);
        done(null);
      });
    };
    const flush = () =>
      (running ??= Promise.resolve().then(() => {
        running = undefined;
        queued.splice(0).forEach((put) => put());
      }));
    const tiddlerInfo: Record<string, unknown> = {};
    Object.assign($tw, { syncer: { tiddlerInfo, syncadaptor: { saveTiddler, flush } } });
    Object.assign(($tw as { wiki: object }).wiki, { getChangeCount: () => 3 });
    loadDueCards(NOW).forEach((item) => saveReview(item, "easy", NOW));
    await vi.waitFor(() => expect(disk).toEqual([notes.get("One")?.text, notes.get("Two")?.text]), { timeout: 100 });
    expect(tiddlerInfo.Two).toMatchObject({ changeCount: 3 });
  });

  it("puts the same markers in an open draft, so confirming it keeps them", () => {
    write("Trip", "alpha :: one\nbeta :: two");
    notes.set("Draft of 'Trip'", {
      title: "Draft of 'Trip'",
      "draft.of": "Trip",
      text: "new line\nalpha :: one, edited\nbeta :: two",
    });
    saveReview(loadDueCards(NOW)[0]!, "easy", NOW);
    const ids = (title: string) => String(notes.get(title)?.text).match(/<!--srs:\w+-->/g);
    expect(marked("Draft of 'Trip'")).toBe("new line\nalpha :: one, edited <!--srs:ID-->\nbeta :: two <!--srs:ID-->");
    expect(ids("Draft of 'Trip'")).toEqual(ids("Trip"));
  });
});

describe("wiki-cards: an outline line", () => {
  it("is reviewed once, with its id stored on the line", () => {
    notes.set("alpha :: one", { title: "alpha :: one", "outline-parent": "", text: "" });
    expect(saveReview(loadDueCards(NOW)[0]!, "easy", NOW)).toBe(true);
    expect(notes.get("alpha :: one")?.["srs-id"]).toMatch(/^\w{10}$/);
    expect(loadDueCards(NOW)).toEqual([]);
  });
});
