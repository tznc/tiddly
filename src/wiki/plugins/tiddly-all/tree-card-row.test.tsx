import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AllListPage } from "./all-view";

const NOTES: Record<string, Record<string, unknown>> = {
  Trip: { tags: "$:/tags/TreeRoot" },
  "Trip/Card 1": { "tree-root": "Trip", text: "Book the **ferry**" },
  "Trip/Card 2": { "tree-root": "Trip" },
  "Lost/Card 1": { "tree-root": "Lost", text: "alone" },
  Plain: { text: "words" },
};

describe("All page rows of tree cards", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("names the tree and shows the card's words, and leaves other rows as they are", () => {
    vi.stubGlobal("$tw", {
      wiki: {
        getTiddler: (title: string) => (NOTES[title] ? { fields: NOTES[title] } : undefined),
        filterTiddlers: (filter: string) => (filter.startsWith("[all[tiddlers]!is") ? Object.keys(NOTES) : []),
      },
    });
    render(<AllListPage navigate={() => {}} />);
    const row = (title: string) => screen.getByRole("button", { name: title }).parentElement?.textContent;
    expect(row("Trip/Card 1")).toBe("Trip/Card 1in Trip · Book the ferry");
    expect(row("Trip/Card 2")).toBe("Trip/Card 2in Trip");
    expect(row("Lost/Card 1")).toBe("Lost/Card 1");
    expect(row("Plain")).toBe("Plain");
  });
});
