import { describe, expect, it } from "vitest";

import { shouldStayInJournalMode } from "../tiddly-inbox/journal-list";

describe("journal-list", () => {
  it("shouldStayInJournalMode keeps drafts of journal entries", () => {
    const set = new Set(["2026-01-15"]);
    const getTiddler = (t: string) =>
      t === "draft"
        ? { fields: { "draft.of": "2026-01-15" } }
        : undefined;
    expect(shouldStayInJournalMode("2026-01-15", set, getTiddler)).toBe(true);
    expect(shouldStayInJournalMode("draft", set, getTiddler)).toBe(true);
    expect(shouldStayInJournalMode("Other", set, getTiddler)).toBe(false);
    expect(shouldStayInJournalMode("$:/ControlPanel", set, getTiddler)).toBe(false);
  });
});
