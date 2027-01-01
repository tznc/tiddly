import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Frame, type Page, test } from "@playwright/test";
import { manifest, outDir } from "./capture";

type Note = Record<string, string>;
type WikiWindow = Window & { $tw: { wiki: { addTiddler: (fields: Note) => void } } };

const openReview = async (page: Page, notes: Note[]) => {
  await page.goto("/web/");
  const iframe = page.locator('iframe[src*="/web/wiki/"]');
  await expect(iframe.contentFrame().getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  const wiki = (await (await iframe.elementHandle())!.contentFrame())!;
  await wiki.evaluate((list) => {
    for (const note of list) (window as unknown as WikiWindow).$tw.wiki.addTiddler(note);
  }, notes);
  await wiki.getByRole("button", { name: "Review view" }).click();
  return wiki;
};

const shoot = async (page: Page, wiki: Frame, selector: string, name: string, expectation: string) => {
  const theme = test.info().project.use.colorScheme ?? "light";
  const file = `docs-srs-${name}-${theme}.png`;
  mkdirSync(outDir, { recursive: true });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(500);
  const box = (await wiki.locator(selector).boundingBox())!;
  const clip = { x: box.x - 16, y: box.y - 16, width: box.width + 32, height: box.height + 32 };
  const style = `body * { visibility: hidden } iframe, ${selector}, ${selector} * { visibility: visible !important }`;
  await page.screenshot({ path: join(outDir, file), clip, style });
  const record = manifest({ name, expectations: [expectation] }, file);
  writeFileSync(join(outDir, file.replace(/png$/, "json")), `${JSON.stringify(record, null, 2)}\n`);
};

/* Takes the docs' Flashcards pictures. To renew them, save each PNG as WebP in web/static/img/docs/tiddly-srs/. */
test.describe("docs-srs pictures", () => {
  test.use({ viewport: { width: 1040, height: 900 }, deviceScaleFactor: 2 });

  test("docs-srs: a deck and the Home tile", async ({ page }) => {
    const wiki = await openReview(page, [
      { title: "Spanish", tags: "Language", text: "perro :: dog\ngato :: cat" },
      { title: "Capitals", text: "Capital of France :: Paris" },
    ]);
    await wiki.getByRole("button", { name: "New deck" }).click();
    await wiki.getByLabel("Deck name").fill("Languages");
    await wiki.getByRole("textbox", { name: "Filter" }).fill("[tag[Language]]");
    await expect(wiki.getByText("Matches 2 cards in 1 note")).toBeVisible();
    await shoot(page, wiki, '[role="dialog"]', "deck", "The New deck dialog says Matches 2 cards in 1 note");
    await wiki.getByRole("button", { name: "Save deck" }).click();
    await expect(wiki.locator(".tiddly-srs-question")).toHaveText("perro");
    await shoot(page, wiki, ".tiddly-srs-manager", "deck-review", "The Languages deck is selected and has 2 cards due");
    await wiki.getByRole("button", { name: "Home", exact: true }).click();
    await expect(wiki.locator(".tiddly-srs-home")).toContainText("3 due");
    await shoot(
      page,
      wiki,
      ":has(> .tiddly-tile-title):has(.tiddly-srs-home)",
      "home",
      "The tile reads 3 due and has a Start review button",
    );
  });
});
