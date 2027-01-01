import { describe, expect, it } from "vitest";

import {
  buildReview,
  DECK_PREFIX,
  deckSourceTitles,
  deckTitleForName,
  formatInterval,
  parseDeck,
  pendingLines,
} from "./deck";
import { gradeCard, newCardState, toStateFields } from "./srs-core";

const NOW = new Date("2026-12-01T10:00:00.000Z");

describe("deck: building the review queue", () => {
  const notes = [
    { title: "Geography", fields: { text: "Capital of France :: Paris <!--srs:fr1-->\nCapital of Japan :: Tokyo" } },
    { title: "Plain", fields: { text: "No cards here" } },
  ];

  it("treats cards without a state tiddler as new and due now", () => {
    const { queue } = buildReview(notes, [], NOW);
    expect(queue.map((item) => item.card.question)).toEqual(["Capital of France", "Capital of Japan"]);
    expect(queue.every((item) => item.state.phase === "new")).toBe(true);
  });

  it("uses the saved state and leaves out cards that are not due", () => {
    const graded = gradeCard(newCardState(NOW), "easy", NOW, { fuzz: false }).state;
    const { queue } = buildReview(notes, [toStateFields("fr1", "Geography", graded)], NOW);
    expect(queue.map((item) => item.card.question)).toEqual(["Capital of Japan"]);
  });

  it("caps new cards", () => {
    expect(buildReview(notes, [], NOW, { newLimit: 1 }).queue).toHaveLength(1);
  });

  it("ignores state tiddlers whose card no longer exists", () => {
    const orphan = toStateFields("gone", "Deleted", newCardState(NOW));
    expect(buildReview(notes, [orphan], NOW).queue).toHaveLength(2);
  });
});

describe("deck: what is still to come", () => {
  const due = (id: string, minutes: number) => {
    const at = new Date(NOW.getTime() + minutes * 60_000);
    return toStateFields(id, "Trip", { ...newCardState(NOW), phase: "learning", due: at });
  };
  const lines = (text: string, states: Record<string, unknown>[]) =>
    pendingLines(buildReview([{ title: "Trip", fields: { text } }], states, NOW, { newLimit: 0 }), NOW, 1);

  it("counts the cards that come back within the hour and the new cards over the limit", () => {
    const text = "a :: 1 <!--srs:a-->\nb :: 2 <!--srs:b-->\nc :: 3 <!--srs:c-->\nd :: 4\ne :: 5";
    expect(lines(text, [due("a", 1), due("b", 10), due("c", 61)])).toEqual([
      "2 cards come back, the first in 1 min.",
      "2 new cards wait for later days (limit: 1 new cards a day).",
    ]);
  });

  it("says nothing when nothing is to come", () => {
    expect(lines("a :: 1 <!--srs:a-->", [due("a", 3000)])).toEqual([]);
  });
});

describe("deck: cloze cards of one line", () => {
  const text = "The {{c1::Seine}} runs through {{c2::Paris}}. <!--srs:s1-->\n{{c1::Rome}} <!--srs:r1-->";
  const notes = [{ title: "Geo", fields: { text } }];
  const grade = (id: string, at = NOW) =>
    toStateFields(id, "Geo", gradeCard(newCardState(at), "again", at, { fuzz: false }).state);
  const later = new Date(NOW.getTime() + 5 * 60_000);
  const ids = (states: Record<string, unknown>[], now = later, newLimit?: number) =>
    buildReview(notes, states, now, { newLimit }).queue.map((item) => item.cardId);

  it("holds back the others for the day once one was reviewed", () => {
    expect(ids([grade("s1-c1")])).toEqual(["s1-c1", "r1-c1"]);
    expect(ids([grade("s1-c1")], new Date(NOW.getTime() + 86_400_000))).toContain("s1-c2");
  });

  it("does not spend the new-card limit on a held back card", () => {
    expect(ids([grade("s1-c1")], later, 1)).toEqual(["s1-c1", "r1-c1"]);
  });

  it("does not count a held back card as over the new-card limit", () => {
    expect(buildReview(notes, [grade("s1-c1")], later, { newLimit: 0 }).heldNew).toBe(1);
  });

  it("keeps cards that were both reviewed today", () => {
    expect(ids([grade("s1-c1"), grade("s1-c2")])).toEqual(["s1-c1", "s1-c2", "r1-c1"]);
  });
});

describe("deck: interval labels", () => {
  const at = (ms: number) => new Date(NOW.getTime() + ms);

  it("labels minutes, hours, days, months and years", () => {
    expect(formatInterval(NOW, at(30_000))).toBe("<1m");
    expect(formatInterval(NOW, at(10 * 60_000))).toBe("10m");
    expect(formatInterval(NOW, at(3 * 3_600_000))).toBe("3h");
    expect(formatInterval(NOW, at(4 * 86_400_000))).toBe("4d");
    expect(formatInterval(NOW, at(62 * 86_400_000))).toBe("2mo");
    expect(formatInterval(NOW, at(800 * 86_400_000))).toBe("2.2y");
  });
});

describe("deck: saved filter decks", () => {
  it("reads a deck tiddler's name and filter", () => {
    expect(
      parseDeck("$:/plugins/tiddly-app-srs/decks/spanish", { caption: "Spanish", filter: "[tag[Spanish]]" }),
    ).toEqual({
      title: "$:/plugins/tiddly-app-srs/decks/spanish",
      name: "Spanish",
      filter: "[tag[Spanish]]",
    });
  });

  it("rejects a deck without a name or filter", () => {
    expect(parseDeck("$:/plugins/tiddly-app-srs/decks/x", { caption: "X" })).toBeNull();
    expect(parseDeck("$:/plugins/tiddly-app-srs/decks/x", { filter: "[tag[X]]" })).toBeNull();
  });

  it("titles a new deck from its name and avoids collisions", () => {
    expect(deckTitleForName("Spanish Verbs!", [])).toBe(`${DECK_PREFIX}spanish-verbs`);
    expect(deckTitleForName("Spanish Verbs", [`${DECK_PREFIX}spanish-verbs`])).toBe(`${DECK_PREFIX}spanish-verbs-2`);
    expect(deckTitleForName("!!!", [])).toBe(`${DECK_PREFIX}deck`);
  });

  it("keeps only non-system titles from a deck's filter result", () => {
    expect(deckSourceTitles(["Note", "$:/config/x", "Other"])).toEqual(["Note", "Other"]);
  });
});
