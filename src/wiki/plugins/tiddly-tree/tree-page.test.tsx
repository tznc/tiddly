import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, expect, it } from "vitest";

import { installConfirmDialog } from "../components/confirm-dialog";
import { TREE_ROOT_FIELD } from "./tree-core";
import { TreePage } from "./tree-page";

beforeAll(installConfirmDialog);
afterEach(cleanup);

const setup = () => {
  const notes = new Map<string, Record<string, unknown>>([
    ["Plan", {}],
    ["Plan/Card 1", { [TREE_ROOT_FIELD]: "Plan" }],
    ["Other", {}],
  ]);
  (globalThis as unknown as { $tw: unknown }).$tw = {
    wiki: {
      filterTiddlers: () => [...notes.keys()],
      getTiddlersWithTag: () => ["Plan", "Other"].filter((title) => notes.has(title)),
      getTiddler: (title: string) => (notes.has(title) ? { fields: notes.get(title) } : undefined),
      getTiddlerText: () => "",
      deleteTiddler: (title: string) => notes.delete(title),
    },
  };
  render(<TreePage />);
  return { notes, user: userEvent.setup() };
};

it("deletes a tree and its cards only after the question in the page is confirmed", async () => {
  const { notes, user } = setup();
  await user.click(screen.getByRole("button", { name: "Delete Plan" }));
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect([...notes.keys()]).toEqual(["Plan", "Plan/Card 1", "Other"]);
  await user.click(screen.getByRole("button", { name: "Delete Plan" }));
  await user.click(await screen.findByRole("button", { name: "Delete tree" }));
  await waitFor(() => expect([...notes.keys()]).toEqual(["Other"]));
  await waitFor(() => expect(screen.queryByText("Plan")).toBeNull());
});

it("keeps the cards when the tree is gone by the time of the answer", async () => {
  const { notes, user } = setup();
  await user.click(screen.getByRole("button", { name: "Delete Plan" }));
  const confirm = await screen.findByRole("button", { name: "Delete tree" });
  notes.delete("Plan");
  await user.click(confirm);
  await waitFor(() => expect(screen.queryByText("Plan")).toBeNull());
  expect([...notes.keys()]).toEqual(["Plan/Card 1", "Other"]);
});
