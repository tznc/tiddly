import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AllListPage } from "./all-view";

describe("All page row", () => {
  const apple = { fields: { title: "Apple" } };

  beforeEach(() => {
    vi.stubGlobal("$tw", {
      wiki: {
        getTiddler: (title: string) => (title === "Apple" ? apple : undefined),
        filterTiddlers: (filter: string) => (filter.startsWith("[all[tiddlers]!is") ? ["Apple"] : []),
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("opens the note from its title, and unfolds the preview only from the chevron", async () => {
    const navigate = vi.fn();
    render(<AllListPage navigate={navigate} />);
    const chevron = screen.getByRole("button", { name: "Show preview" });
    expect(chevron.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(screen.getByRole("button", { name: "Apple" }));
    expect(navigate).toHaveBeenCalledWith("Apple");
    expect(chevron.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(chevron);
    expect(screen.getByRole("button", { name: "Hide preview" }).getAttribute("aria-expanded")).toBe("true");
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
