import { describe, expect, it } from "vitest";

import { cardId, FLASHCARD_FIELD, parseCards } from "./cards";

describe("cards: parsing flashcards out of tiddlers", () => {
  it("reads one card per `question :: answer` line", () => {
    const cards = parseCards("Geography", { text: "Intro line\nCapital of France :: Paris\nCapital of Japan  ::  Tokyo" });
    expect(cards.map(({ question, answer }) => [question, answer])).toEqual([
      ["Capital of France", "Paris"],
      ["Capital of Japan", "Tokyo"],
    ]);
    expect(cards.every((card) => card.source === "Geography")).toBe(true);
  });

  it("reads a multi-line card: question, a lone ?, then answer lines up to a blank line", () => {
    const cards = parseCards("Bio", { text: "What does ATP do?\n?\nStores energy\nfor the cell\n\nUnrelated" });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.question).toBe("What does ATP do?");
    expect(cards[0]?.answer).toBe("Stores energy\nfor the cell");
  });

  it("ignores lines inside code fences and lines with an empty side", () => {
    const text = "```\na :: b\n```\n:: no question\nno answer ::\n";
    expect(parseCards("Code", { text })).toEqual([]);
  });

  it("needs spaces around :: so URLs and code like std::vector are not cards", () => {
    expect(parseCards("Links", { text: "See https://example.com\nstd::vector is a type\nJapan::Tokyo" })).toEqual([]);
  });

  it(`turns a whole tiddler into one card when ${FLASHCARD_FIELD} is yes`, () => {
    const cards = parseCards("Mitochondria", { text: "Powerhouse of the cell", [FLASHCARD_FIELD]: "yes" });
    expect(cards).toEqual([
      { id: cardId("Mitochondria", "Mitochondria"), source: "Mitochondria", kind: "note", question: "Mitochondria", answer: "Powerhouse of the cell" },
    ]);
  });

  it("keeps a card's id when its answer changes and changes it when the question changes", () => {
    const before = parseCards("Geo", { text: "Capital of France :: Paris" })[0];
    const answerEdited = parseCards("Geo", { text: "Capital of France :: Paris, on the Seine" })[0];
    const questionEdited = parseCards("Geo", { text: "Capital city of France :: Paris" })[0];
    expect(answerEdited?.id).toBe(before?.id);
    expect(questionEdited?.id).not.toBe(before?.id);
  });

  it("gives the same question in two tiddlers different ids", () => {
    expect(cardId("A", "Q")).not.toBe(cardId("B", "Q"));
    expect(cardId("A", "Q")).toMatch(/^[0-9a-z]+$/);
  });

  it("finds no cards in an empty tiddler", () => {
    expect(parseCards("Empty", {})).toEqual([]);
  });
});
