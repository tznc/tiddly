import { describe, expect, it } from "vitest";

import { cardsOf, repointCard } from "./tree-family";

const wiki = (tiddlers: Record<string, [root: string, parent: string] | null>) => ({
  filterTiddlers: () => Object.keys(tiddlers).filter((title) => tiddlers[title]),
  getTiddler: (title: string) => {
    if (!(title in tiddlers)) return undefined;
    const card = tiddlers[title];
    return { fields: card ? { title, "tree-root": card[0], "tree-parent": card[1] } : { title } };
  },
});

describe("cardsOf", () => {
  const trees = wiki({
    Book: null,
    One: ["Book", "Book"],
    "One.a": ["Book", "One"],
    Lost: ["Book", "Gone"],
    Other: null,
    Two: ["Other", "Other"],
    Plain: null,
  });

  it("gives a tree every card that names it, even one whose parent is lost", () => {
    expect(cardsOf(trees, "Book").sort()).toEqual(["Lost", "One", "One.a"]);
  });

  it("gives a card only the cards under it", () => {
    expect(cardsOf(trees, "One")).toEqual(["One.a"]);
    expect(cardsOf(trees, "One.a")).toEqual([]);
  });

  it("goes down into a card that is a tree of its own", () => {
    const nested = wiki({
      Book: null,
      Part: ["Book", "Book"],
      Deep: ["Part", "Part"],
      Deeper: ["Deep", "Deep"],
      Loop: ["Deeper", "Deeper"],
      Book2: ["Loop", "Loop"],
    });
    expect(cardsOf(nested, "Book").sort()).toEqual(["Book2", "Deep", "Deeper", "Loop", "Part"]);
    const circle = wiki({ A: ["B", "B"], B: ["A", "A"] });
    expect(cardsOf(circle, "A")).toEqual(["B"]);
  });

  it("reads a circle of parents as the board shows it", () => {
    const circle = wiki({ Book: null, One: ["Book", "Two"], Two: ["Book", "One"] });
    expect(cardsOf(circle, "One")).toEqual(["Two"]);
    expect(cardsOf(circle, "Two")).toEqual([]);
    expect(cardsOf(circle, "Book").sort()).toEqual(["One", "Two"]);
  });

  it("gives a plain or missing note nothing", () => {
    expect(cardsOf(trees, "Plain")).toEqual([]);
    expect(cardsOf(trees, "Nowhere")).toEqual([]);
  });

  it("keeps the same parent name in another tree out of it", () => {
    const shared = wiki({ A: null, B: null, x: ["A", "A"], y: ["B", "x"], z: ["A", "x"] });
    expect(cardsOf(shared, "x")).toEqual(["z"]);
  });
});

describe("cardsOf with open drafts", () => {
  it("takes a draft along only with the card it belongs to", () => {
    const card = (title: string, parent: string, of?: string) => ({
      title,
      "tree-root": "Book",
      "tree-parent": parent,
      ...(of ? { "draft.of": of } : {}),
    });
    const notes = [
      card("Part", "Book"),
      card("In", "Part"),
      card("Moved", "Book"),
      card("In draft", "Part", "In"),
      card("Moved draft", "Part", "Moved"),
      card("Unsaved draft", "Part", "Not there"),
    ];
    const drafts = {
      filterTiddlers: () => notes.map(({ title }) => title),
      getTiddler: (title: string) => {
        const fields = notes.find((note) => note.title === title);
        return fields && { fields };
      },
    };
    expect(cardsOf(drafts, "Part").sort()).toEqual(["In", "In draft"]);
  });
});

describe("repointCard", () => {
  it("changes only the fields that name a renamed note", () => {
    const card = { "tree-root": "Book", "tree-parent": "One", "tree-order": "1000" };
    expect(repointCard(card, new Map([["Book", "Novel"]]))).toEqual({ "tree-root": "Novel" });
    expect(repointCard(card, new Map([["Two", "Three"]]))).toEqual({});
  });
});
