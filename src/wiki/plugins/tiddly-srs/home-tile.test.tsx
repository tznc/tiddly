import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SrsHomeTile } from "./home-tile";

const notes = new Map<string, Record<string, unknown>>();
const anki = (name: string, review: number) => ({ id: name, name, new: 0, learning: 0, review });
const selected = () => notes.get("$:/state/tiddly-srs/deck")?.text;

beforeEach(() => {
  notes.clear();
  vi.stubGlobal("$tw", {
    Tiddler: class {
      constructor(public fields: Record<string, unknown>) {}
    },
    wiki: {
      filterTiddlers: (filter: string) =>
        filter.startsWith("[all[tiddlers]") ? [...notes.keys()].filter((t) => !t.startsWith("$:/")) : [],
      getTiddler: (title: string) => {
        const fields = notes.get(title);
        return fields && { fields };
      },
      getTiddlerText: (title: string, fallback = "") => (notes.get(title)?.text as string) ?? fallback,
      addTiddler: ({ fields }: { fields: Record<string, unknown> }) => notes.set(fields.title as string, fields),
    },
  });
  vi.stubGlobal("__TW_TAURI_BRIDGE__", {
    anki_status: async () => ({ connected: true }),
    anki_decks: async () => [anki("Default", 0), anki("Spanish", 12), anki("Spanish::Verbs", 5)],
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Flashcards Home tile", () => {
  it("offers a review of the Anki deck when only Anki has cards due", async () => {
    const startReview = vi.fn();
    render(<SrsHomeTile startReview={startReview} />);
    expect(await screen.findByText("12 due in Anki")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    expect(selected()).toBe("anki:Spanish");
    expect(startReview).toHaveBeenCalled();
  });

  it("reviews notes, not the Anki deck chosen last, when notes have cards due", () => {
    notes.set("Trip", { title: "Trip", text: "Hotel :: Ritz" });
    notes.set("$:/state/tiddly-srs/deck", { text: "anki:Spanish" });
    render(<SrsHomeTile startReview={() => {}} />);
    expect(screen.getByText("1 due")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    expect(selected()).toBe("");
  });
});
