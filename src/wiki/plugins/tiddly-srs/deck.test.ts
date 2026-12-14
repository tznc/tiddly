import { describe, expect, it } from "vitest";

import { cardId } from "./cards";
import { buildQueue, formatInterval } from "./deck";
import { gradeCard, newCardState, toStateFields } from "./srs-core";

const NOW = new Date("2026-12-01T10:00:00.000Z");

describe("deck: building the review queue", () => {
  const notes = [
    { title: "Geography", fields: { text: "Capital of France :: Paris\nCapital of Japan :: Tokyo" } },
    { title: "Plain", fields: { text: "No cards here" } },
  ];

  it("treats cards without a state tiddler as new and due now", () => {
    const queue = buildQueue(notes, [], NOW);
    expect(queue.map((item) => item.card.question)).toEqual(["Capital of France", "Capital of Japan"]);
    expect(queue.every((item) => item.state.phase === "new")).toBe(true);
  });

  it("uses the saved state and leaves out cards that are not due", () => {
    const franceId = cardId("Geography", "Capital of France");
    const graded = gradeCard(newCardState(NOW), "easy", NOW, { fuzz: false }).state;
    const queue = buildQueue(notes, [toStateFields(franceId, "Geography", graded)], NOW);
    expect(queue.map((item) => item.card.question)).toEqual(["Capital of Japan"]);
  });

  it("caps new cards", () => {
    expect(buildQueue(notes, [], NOW, { newLimit: 1 })).toHaveLength(1);
  });

  it("ignores state tiddlers whose card no longer exists", () => {
    const orphan = toStateFields("gone", "Deleted", newCardState(NOW));
    expect(buildQueue(notes, [orphan], NOW)).toHaveLength(2);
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
