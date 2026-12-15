import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ankiAnswer, ankiCard, ankiDecks, ankiDueCards, ankiMedia, ankiStatus } from "../src/lib/api";
import { startFakeAnki, type FakeAnki } from "./fake-anki";

/** The anki_* commands, through the Rust AnkiConnect client, against a fake AnkiConnect. */
describe("anki commands", () => {
  let anki: FakeAnki;

  beforeEach(async () => {
    anki = await startFakeAnki(
      [
        { id: "10", deck: "Spanish", question: "perro", answer: "dog", queue: "review" },
        { id: "11", deck: "Spanish", question: "gato", answer: "cat", queue: "new" },
      ],
      { "a.png": "iVBORw0K" },
    );
    process.env.TIDDLY_ANKICONNECT_URL = anki.url;
  });

  afterEach(async () => {
    delete process.env.TIDDLY_ANKICONNECT_URL;
    await anki.close();
  });

  it("reports the profile and decks", async () => {
    expect(await ankiStatus()).toEqual({ connected: true, profile: "Fake Anki", error: null });
    expect(await ankiDecks()).toEqual([{ id: "1", name: "Spanish", new: 1, learning: 0, review: 1 }]);
  });

  it("reviews a due card", async () => {
    expect(await ankiDueCards("Spanish")).toEqual(["10", "11"]);
    const card = await ankiCard("10");
    expect(card.answerHtml).toBe("perro<hr id=answer>dog");
    expect(card.answers.map((answer) => answer.label)).toEqual(["1m", "6m", "10m", "4d"]);
    await ankiAnswer("10", "good", card.stateToken, 1200);
    expect(anki.answers).toEqual([{ cardId: "10", rating: "good" }]);
    expect(await ankiDueCards("Spanish")).toEqual(["11"]);
    expect(await ankiMedia("a.png")).toBe("data:image/png;base64,iVBORw0K");
  });

  it("is disconnected when Anki is closed", async () => {
    await anki.close();
    const status = await ankiStatus();
    expect(status.connected).toBe(false);
    expect(status.error).toContain("Anki is not running");
    anki = await startFakeAnki([]);
  });
});
