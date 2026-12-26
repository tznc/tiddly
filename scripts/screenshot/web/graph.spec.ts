import { expect, type Page, test } from "@playwright/test";
import { capture } from "./capture";

const wiki = (page: Page) => page.frameLocator('iframe[src*="/web/wiki/"]');

const saveNote = (page: Page, title: string, text: string, tags = "") =>
  page.evaluate(
    (args) =>
      (
        window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> } }
      ).__TAURI_INTERNALS__.invoke("tw_put_tiddler", args),
    { title, fields: { title, text, tags } },
  );

test("graph: shows a browser wiki's notes and their links", async ({ page }, info) => {
  await page.goto("/web/");
  await expect(wiki(page).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  await saveNote(page, "Gamma", "A leaf.");
  await saveNote(page, "Alpha", "Links to [[Gamma]].", "project");
  await saveNote(page, "Beta", "Links to [[Alpha]].");
  await page.reload();

  await wiki(page).getByRole("button", { name: "Graph view" }).click();
  await expect(wiki(page).getByText("4 notes, 2 links, 1 tag")).toBeVisible();
  await page.waitForTimeout(1_500);
  await capture(page, {
    name: `graph-01-overview-${info.project.name}`,
    expectations: ["The graph draws four notes, with Alpha linked to Beta, Gamma and the project tag."],
  });
  const hasDetailsPanel = info.project.name !== "phone";
  if (!hasDetailsPanel) return;

  await wiki(page).getByRole("combobox", { name: "Find a note" }).fill("alpha");
  await page.keyboard.press("Enter");
  await expect(wiki(page).getByText("Linked from")).toBeVisible();
  await page.waitForTimeout(1_000);
  await capture(page, {
    name: `graph-02-details-${info.project.name}`,
    expectations: ["Details shows Alpha: Gamma is under Links to, and Beta is under Linked from."],
  });
});
