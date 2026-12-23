import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { TreePage } from "./tree-page";

afterEach(cleanup);

it("lists the wiki's trees by name and opens one as a note", async () => {
  (globalThis as unknown as { $tw: unknown }).$tw = { wiki: { getTiddlersWithTag: () => ["Plan", "Novel"] } };
  const opened = vi.fn();
  window.addEventListener("tiddly-shell:navigate-open-solo", (event) => opened((event as CustomEvent).detail.title), {
    once: true,
  });
  render(<TreePage />);
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Novel", "Plan"]);
  await userEvent.setup().click(screen.getByRole("button", { name: "Plan" }));
  expect(opened).toHaveBeenCalledWith("Plan");
});
