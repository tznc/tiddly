import { expect, test } from "@playwright/test";
import { capture } from "./capture";

test("docs-srs: the cards on the page are live", async ({ page }, info) => {
  await page.goto("/docs/reference/plugins/tiddly-srs/");
  await page.getByRole("heading", { name: "Inline pair" }).scrollIntoViewIfNeeded();
  const pair = page.frameLocator('iframe[title="Inline pair cards"]');
  await pair.getByRole("button", { name: /Show answer/ }).click();
  await expect(pair.getByText("Paris")).toBeVisible();
  await pair.getByRole("button", { name: /^Good 10m/ }).click();
  await expect(pair.getByText("You chose Good. Next review in 10m.")).toBeVisible();
  await expect(pair.getByText("Capital of Japan")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(pair.getByText("Tokyo")).toBeVisible();
  await page.keyboard.press("4");
  await expect(pair.getByText("You chose Easy. Next review in 8d.")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(pair.getByRole("button", { name: /^Good 2d/ })).toBeVisible();

  const note = page.frameLocator('iframe[title="Whole-note card"]');
  await page.locator('iframe[title="Whole-note card"]').scrollIntoViewIfNeeded();
  await note.getByRole("button", { name: /Show answer/ }).click();
  await expect(note.getByRole("listitem")).toHaveCount(3);
  await page.getByRole("heading", { name: "Cloze deletions" }).evaluate((node) => node.scrollIntoView());
  const cloze = page.frameLocator('iframe[title="Cloze cards"]');
  await cloze.getByRole("button", { name: /Show answer/ }).click();
  expect(await cloze.getByText("[...]").evaluate((node) => getComputedStyle(node).color)).toBe("rgb(37, 99, 235)");
  await capture(page, {
    name: `docs-srs-live-${info.project.name}`,
    expectations: ["The cloze card shows Seine highlighted in its answer, with four grade buttons below it."],
  });
});
