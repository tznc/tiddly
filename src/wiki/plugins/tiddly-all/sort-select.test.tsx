import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AllListPage } from "./all-view";

const dayInDecember2026 = (n: number) => new Date(Date.UTC(2026, 11, n, 12));

const notes: Record<string, Record<string, unknown>> = {
  Cherry: { created: dayInDecember2026(23), modified: dayInDecember2026(26) },
  apple: { created: dayInDecember2026(24), modified: dayInDecember2026(24) },
  Banana: { created: dayInDecember2026(26), modified: dayInDecember2026(25) },
};

const listedTitles = () => screen.getAllByRole("button", { name: /apple|Banana|Cherry/ }).map((row) => row.textContent);

describe("All page sort select", () => {
  beforeEach(() => {
    vi.stubGlobal("$tw", {
      wiki: {
        getTiddler: (title: string) => (notes[title] ? { fields: notes[title] } : undefined),
        filterTiddlers: (filter: string) => (filter.startsWith("[all[tiddlers]!is") ? Object.keys(notes) : []),
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("sorts by last change, creation date or title", async () => {
    render(<AllListPage navigate={() => {}} />);
    const select = screen.getByRole("combobox", { name: "Sort notes" });

    expect((select as HTMLSelectElement).value).toBe("changed");
    expect(listedTitles()).toEqual(["Cherry", "Banana", "apple"]);

    await userEvent.selectOptions(select, "Newest");
    expect(listedTitles()).toEqual(["Banana", "apple", "Cherry"]);

    await userEvent.selectOptions(select, "Title A-Z");
    expect(listedTitles()).toEqual(["apple", "Banana", "Cherry"]);
  });
});
