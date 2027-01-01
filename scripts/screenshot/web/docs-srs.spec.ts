import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Frame, type Page, test } from "@playwright/test";
import { manifest, outDir } from "./capture";

// The pictures in web/docs/reference/plugins/tiddly-srs.md. To renew them, run this spec in both
// themes, then save each PNG as WebP in web/static/img/docs/tiddly-srs/.
test.use({ viewport: { width: 1040, height: 900 }, deviceScaleFactor: 2 });

type Note = Record<string, string>;
type WikiWindow = Window & { $tw: { wiki: { addTiddler: (fields: Note) => void } } };

/** Opens a new browser wiki that holds `notes`, on its Review view. */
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
  // Only the subject shows, so the margin holds no slices of what is around it.
  const style = `body * { visibility: hidden } iframe, ${selector}, ${selector} * { visibility: visible !important }`;
  await page.screenshot({ path: join(outDir, file), clip, style });
  const record = manifest({ name, expectations: [expectation] }, file);
  writeFileSync(join(outDir, file.replace(/png$/, "json")), `${JSON.stringify(record, null, 2)}\n`);
};

const CARDS: { name: string; note: Note; question: string; answer: string }[] = [
  {
    name: "inline",
    note: { title: "Capitals", text: "Capital of France :: Paris\nCapital of Japan :: Tokyo" },
    question: "Capital of France",
    answer: "Paris",
  },
  {
    name: "definition",
    note: { title: "Energy", text: "; What does ATP do?\n: Stores energy\n: Releases it when split" },
    question: "What does ATP do?",
    answer: "Releases it when split",
  },
  {
    name: "cloze",
    note: { title: "Rivers", text: "The {{c1::Seine}} runs through {{c2::Paris}}." },
    question: "The [...] runs through Paris.",
    answer: "The Seine runs through Paris.",
  },
  {
    name: "hint",
    note: { title: "Cell", text: "The {{c1::mitochondria::organelle}} makes ATP." },
    question: "The [organelle] makes ATP.",
    answer: "The mitochondria makes ATP.",
  },
  {
    name: "note",
    note: {
      title: "How do I brew pour-over coffee?",
      flashcard: "yes",
      text: "# Rinse the filter.\n# Add 15 g of ground coffee.\n# Pour 250 g of water at 94 °C.",
    },
    question: "How do I brew pour-over coffee?",
    answer: "Rinse the filter.",
  },
  {
    name: "outline",
    note: { title: "Boiling point of water :: 100 °C", "outline-parent": "Chemistry", text: "" },
    question: "Boiling point of water",
    answer: "100 °C",
  },
  {
    name: "fields",
    note: { title: "Peru", capital: "Lima", text: "What is the capital of <<currentTiddler>>? :: {{!!capital}}" },
    question: "What is the capital of Peru?",
    answer: "Lima",
  },
];

for (const { name, note, question, answer } of CARDS) {
  test(`docs-srs: ${name} card`, async ({ page }) => {
    const wiki = await openReview(page, [note]);
    await expect(wiki.locator(".tiddly-srs-question")).toHaveText(question);
    if (name === "cloze") {
      await shoot(page, wiki, ".tiddly-srs-review", "cloze-question", `The card asks "${question}"`);
    }
    await page.keyboard.press("Space");
    await expect(wiki.locator(".tiddly-srs-answer")).toContainText(answer);
    await shoot(page, wiki, ".tiddly-srs-review", name, `The card asks "${question}" and the answer shows "${answer}"`);
  });
}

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
