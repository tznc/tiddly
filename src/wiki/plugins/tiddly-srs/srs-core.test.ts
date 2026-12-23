import { describe, expect, it } from "vitest";

import {
  appendLogEntry,
  dueQueue,
  fromStateFields,
  gradeCard,
  isDue,
  logTitle,
  newCardState,
  parseLog,
  parseTwDate,
  stateTitle,
  stringifyTwDate,
  toStateFields,
  type CardState,
} from "./srs-core";

const NOW = new Date("2026-12-01T10:00:00.000Z");
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const noFuzz = { fuzz: false } as const;

describe("srs-core: TiddlyWiki dates", () => {
  it("stringifies to the UTC YYYYMMDDHHMMSSmmm form TiddlyWiki stores", () => {
    expect(stringifyTwDate(new Date("2026-03-04T05:06:07.089Z"))).toBe("20260304050607089");
  });

  it("parses what it stringifies", () => {
    expect(parseTwDate("20260304050607089")?.toISOString()).toBe("2026-03-04T05:06:07.089Z");
  });

  it("parses short forms without milliseconds", () => {
    expect(parseTwDate("20260304050607")?.toISOString()).toBe("2026-03-04T05:06:07.000Z");
  });

  it("returns null for junk", () => {
    expect(parseTwDate("tomorrow")).toBeNull();
    expect(parseTwDate(undefined)).toBeNull();
  });
});

describe("srs-core: scheduling", () => {
  it("a new card is due immediately", () => {
    const state = newCardState(NOW);
    expect(state.phase).toBe("new");
    expect(state.reps).toBe(0);
    expect(isDue(state, NOW)).toBe(true);
  });

  it("grading good moves a new card into learning and later", () => {
    const { state } = gradeCard(newCardState(NOW), "good", NOW, noFuzz);
    expect(state.phase).toBe("learning");
    expect(state.reps).toBe(1);
    expect(state.due.getTime()).toBeGreaterThan(NOW.getTime());
    expect(state.lastReview?.toISOString()).toBe(NOW.toISOString());
    expect(isDue(state, NOW)).toBe(false);
  });

  it("easy schedules further out than good, and good further than again", () => {
    const start = newCardState(NOW);
    const again = gradeCard(start, "again", NOW, noFuzz).state.due.getTime();
    const good = gradeCard(start, "good", NOW, noFuzz).state.due.getTime();
    const easy = gradeCard(start, "easy", NOW, noFuzz).state.due.getTime();
    expect(again).toBeLessThan(good);
    expect(good).toBeLessThan(easy);
    expect(gradeCard(start, "easy", NOW, noFuzz).state.phase).toBe("review");
  });

  it("forgetting a review card counts a lapse and relearns it", () => {
    const learned = gradeCard(newCardState(NOW), "easy", NOW, noFuzz).state;
    const { state } = gradeCard(learned, "again", learned.due, noFuzz);
    expect(state.lapses).toBe(1);
    expect(state.phase).toBe("relearning");
  });

  it("a higher retention target schedules sooner", () => {
    const learned = gradeCard(newCardState(NOW), "easy", NOW, noFuzz).state;
    const relaxed = gradeCard(learned, "good", learned.due, { ...noFuzz, retention: 0.8 }).state.due.getTime();
    const strict = gradeCard(learned, "good", learned.due, { ...noFuzz, retention: 0.97 }).state.due.getTime();
    expect(strict).toBeLessThan(relaxed);
  });

  it("returns a log entry describing the review", () => {
    const { entry, state } = gradeCard(newCardState(NOW), "hard", NOW, noFuzz);
    expect(entry).toEqual({
      grade: "hard",
      reviewedAt: NOW.toISOString(),
      phaseBefore: "new",
      due: state.due.toISOString(),
    });
  });
});

describe("srs-core: state tiddlers", () => {
  it("keeps card state under $:/srs/state/", () => {
    expect(stateTitle("abc123")).toBe("$:/srs/state/abc123");
  });

  it("round-trips a state through tiddler fields", () => {
    const { state } = gradeCard(newCardState(NOW), "good", NOW, noFuzz);
    const fields = toStateFields("abc123", "Mitochondria", state);
    expect(fields.title).toBe("$:/srs/state/abc123");
    expect(fields["srs-source"]).toBe("Mitochondria");
    expect(fields["srs-due"]).toBe(stringifyTwDate(state.due));
    expect(Object.values(fields).every((value) => typeof value === "string")).toBe(true);
    expect(fromStateFields(fields)).toEqual({ cardId: "abc123", source: "Mitochondria", state });
  });

  it("round-trips a new card that has never been reviewed", () => {
    const state = newCardState(NOW);
    expect(fromStateFields(toStateFields("n1", "Note", state))?.state).toEqual(state);
  });

  it("rejects fields that are not a card state", () => {
    expect(fromStateFields({ title: "Note", text: "hello" })).toBeNull();
    expect(fromStateFields({ title: "$:/srs/state/x", "srs-card": "x", "srs-due": "nope" })).toBeNull();
  });
});

describe("srs-core: due queue", () => {
  const entry = (cardId: string, due: Date, phase: CardState["phase"] = "review") => ({
    cardId,
    source: cardId,
    state: { ...newCardState(NOW), phase, due },
  });

  it("lists only due cards, oldest due first", () => {
    const queue = dueQueue([entry("later", days(2)), entry("b", minutes(-5)), entry("a", days(-1))], NOW);
    expect(queue.map((item) => item.cardId)).toEqual(["a", "b"]);
  });

  it("puts reviews before new cards and caps new cards", () => {
    const queue = dueQueue(
      [entry("n1", days(-3), "new"), entry("n2", days(-2), "new"), entry("r1", minutes(-1))],
      NOW,
      { newLimit: 1 },
    );
    expect(queue.map((item) => item.cardId)).toEqual(["r1", "n1"]);
  });
});

describe("srs-core: review log", () => {
  it("names one log tiddler per UTC day", () => {
    expect(logTitle(NOW)).toBe("$:/srs/log/2026-12-01");
  });

  it("appends JSON lines and reads them back", () => {
    const first = {
      cardId: "a",
      grade: "good" as const,
      reviewedAt: NOW.toISOString(),
      phaseBefore: "new" as const,
      due: NOW.toISOString(),
    };
    const second = { ...first, cardId: "b", grade: "again" as const };
    const text = appendLogEntry(appendLogEntry("", first), second);
    expect(text.split("\n").filter(Boolean)).toHaveLength(2);
    expect(parseLog(text)).toEqual([first, second]);
  });

  it("skips unreadable log lines", () => {
    expect(parseLog('not json\n{"cardId":"a"}\n')).toEqual([{ cardId: "a" }]);
  });
});
