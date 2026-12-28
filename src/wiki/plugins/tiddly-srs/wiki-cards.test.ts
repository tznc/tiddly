import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { newCardState, toStateFields } from "./srs-core";
import { countDeckCards, loadDueCards, saveReview } from "./wiki-cards";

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
    notes.set("Trip", {
      title: "Trip",
      text: "alpha :: one\n\nbeta :: two",
      type: type === "wikitext" ? "" : type,
    });
    saveReview(loadDueCards(NOW)[0]!, "easy", NOW);
    const [, id] = /beta :: two <!--srs:(\w+)-->/.exec(notes.get("Trip")?.text as string)!;
    notes.set("Trip", { ...notes.get("Trip"), text: hidden.replace("ID", id!) });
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
    notes.set("Trip", { ...notes.get("Trip"), text: text.replace("ID", id!) });
    const before = structuredClone([...notes]);
    expect(saveReview(item!, "good", NOW)).toBe(false);
    expect([...notes]).toEqual(before);
  });

  it("writes notes, schedules and the log without waiting for the syncer, also while a flush runs", async () => {
    write("One", "alpha :: one");
    write("Two", "beta :: two");
    let queued: (() => void)[] = [];
    let running: Promise<void> | undefined;
    const disk = new Map<unknown, Fields>();
    const saveTiddler = ({ fields }: { fields: Fields }, done: (error: null) => void) => {
      queued.push(() => {
        disk.set(fields.title, fields);
        done(null);
      });
    };
    const flush = () =>
      (running ??= Promise.resolve().then(() => {
        running = undefined;
        queued.splice(0).forEach((put) => put());
      }));
    const tiddlerInfo: Record<string, unknown> = {};
    Object.assign($tw, {
      syncer: { tiddlerInfo, syncadaptor: { saveTiddler, flush } },
    });
    Object.assign(($tw as { wiki: object }).wiki, { getChangeCount: () => 3 });
    loadDueCards(NOW).forEach((item) => saveReview(item, "easy", NOW));
    await vi.waitFor(() => expect(disk).toEqual(notes), { timeout: 100 });
    expect([...disk.keys()].filter((title) => String(title).startsWith("$:/srs/"))).toHaveLength(3);
    expect(tiddlerInfo.Two).toMatchObject({ changeCount: 3 });

    // The next review of a marked card changes only its schedule and the log.
    disk.clear();
    const later = new Date("2027-01-01T10:00:00.000Z");
    saveReview(loadDueCards(later)[0]!, "good", later);
    await vi.waitFor(() => expect(disk.size).toBe(2), { timeout: 100 });
    disk.forEach((fields, title) => expect(fields).toEqual(notes.get(String(title))));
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

describe("wiki-cards: a line that ends up with several markers", () => {
  const LATER = new Date("2027-06-01T10:00:00.000Z");
  const text = () => String(notes.get("Trip")?.text);
  const lines = () => text().split("\n");

  function gradeSecond(first: string, second: string) {
    write("Trip", `${first}\n${second}`);
    const item = loadDueCards(NOW).find((each) => each.card.line === 1)!;
    expect(saveReview(item, "good", NOW)).toBe(true);
    return [...notes.keys()].find((title) => title.startsWith("$:/srs/state/"))!.slice("$:/srs/state/".length);
  }

  const scheduled = () => loadDueCards(LATER).filter(({ state }) => state.phase !== "new");

  it.each([
    ["inline cards are joined", "France :: Paris", "Peru :: Lima", (all: string[]) => all.join(" ")],
    ["cloze lines are joined", "{{c1::Paris}}", "{{c1::Lima}} {{c2::Peru}}", (all: string[]) => all.join(" ")],
    ["a pending term gets a reviewed answer", "A :: b", "C :: d", ([a, b]: string[]) => `; ${a}\n: ${b}`],
    ["a pending answer precedes a reviewed one", "A :: b", "C :: d", ([a, b]: string[]) => `; T\n: ${a}\n: ${b}`],
    [
      "a joined answer line after a blank line stays its own card",
      "A :: b",
      "C :: d",
      (all: string[]) => `; T\n: x\n\n: ${all.join(" ")}`,
    ],
    ["a joined line becomes a heading", "A :: b", "C :: d", (all: string[]) => `! ${all.join(" ")}`],
  ])("keeps the reviewed card's history when %s", (_name, first, second, edit) => {
    const cardId = gradeSecond(first, second);
    write("Trip", edit(lines()));
    expect(scheduled().map((each) => each.cardId)).toEqual([cardId]);
  });

  it("keeps the first of two cards that were both graded, one under its pending id", () => {
    gradeSecond("France :: Paris", "Peru :: Lima");
    const france = loadDueCards(NOW).find((each) => each.card.line === 0)!;
    expect(saveReview(france, "good", NOW)).toBe(true);
    write("Trip", lines().join(" "));
    expect(scheduled().map((each) => each.cardId)).toEqual([france.cardId]);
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

  it("reads an unchanged heading again once its card with a pending id has its first review", () => {
    const id = "n0123456789";
    write("Trip", `! Hotel :: Ritz <!--srs:${id}-->`);
    expect(loadDueCards(NOW)).toEqual([]);
    const state = `$:/srs/state/${id}`;
    notes.set(state, toStateFields(id, "Trip", newCardState(NOW)));
    expect(loadDueCards(NOW).map(({ cardId }) => cardId)).toEqual([id]);
    notes.delete(state);
    expect(loadDueCards(NOW)).toEqual([]);
  });
});
