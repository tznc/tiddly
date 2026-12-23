import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { draftFields, newDraft } from "./drafts";
import { buildWorkshopPack } from "./pack";
import { WorkshopPage, wikiStore } from "./page";

const setup = (canTurnOn: boolean) => {
  const tiddlers = new Map<string, Record<string, string>>();
  const wiki = {
    allTitles: () => [...tiddlers.keys()],
    getTiddler: (title: string) => (tiddlers.has(title) ? { fields: tiddlers.get(title)! } : undefined),
    addTiddler: (fields: Record<string, string>) => void tiddlers.set(fields.title, fields),
    deleteTiddler: (title: string) => void tiddlers.delete(title),
  };
  const [on, edited, review, draft] = ["Clock", "Diary", "Maps", "Quotes"].map((name) => newDraft(wiki, name));
  const packs = [on, edited, review].map((plugin) => buildWorkshopPack(plugin));
  for (const fields of packs) wiki.addTiddler(fields);
  for (const plugin of [on, { ...edited, name: "Diary 2" }, review, draft]) wiki.addTiddler(draftFields(plugin));
  const bridge = { tw_put_tiddler: vi.fn(), can_turn_on_plugins: () => canTurnOn };
  const shell = { __TW_TAURI_BRIDGE__: bridge, __TIDDLY_BOOT_PLUGINS__: canTurnOn ? packs.slice(0, 2) : [] };
  render(<WorkshopPage store={wikiStore(wiki, shell, () => {})} />);
  return { tiddlers, user: userEvent.setup() };
};
const row = (name: string) => within(screen.getByText(name).closest("li")!);

describe("WorkshopPage", () => {
  afterEach(cleanup);

  it("shows which plugins are on, and which wait for the user", () => {
    setup(true);
    expect(row("Clock").getByText("On")).toBeTruthy();
    expect(row("Diary 2").getByText("Needs update")).toBeTruthy();
    expect(row("Maps").getByText("Needs review")).toBeTruthy();
    expect(row("Quotes").getByText("Draft")).toBeTruthy();
  });

  it("does not ask for a review where plugins cannot be turned on", () => {
    setup(false);
    expect(row("Maps").getByText("Saved, off")).toBeTruthy();
  });

  it("warns that a plugin is on before it deletes it, and only then", async () => {
    const { tiddlers, user } = setup(true);
    const warned: string[] = [];
    for (const name of ["Clock", "Diary 2", "Maps", "Quotes"]) {
      await user.click(screen.getByRole("button", { name: `Delete ${name}` }));
      const dialog = within(await screen.findByRole("dialog", { name: `Delete ${name}?` }));
      if (dialog.queryByText(/It is on\. Notes that use it will stop showing it\./)) warned.push(name);
      await user.click(dialog.getByRole("button", { name: "Cancel" }));
    }
    expect(warned).toEqual(["Clock", "Diary 2"]);
    await user.click(screen.getByRole("button", { name: "Delete Clock" }));
    await user.click(await screen.findByRole("button", { name: "Delete plugin" }));
    expect([...tiddlers.keys()].filter((title) => title.endsWith("clock"))).toEqual([]);
  });
});
