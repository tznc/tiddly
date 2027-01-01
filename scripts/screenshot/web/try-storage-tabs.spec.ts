import { expect, type Page, test } from "@playwright/test";
import { APP_SHELL_BASE } from "../../../web/src/lib/app-shell";
import { capture } from "./capture";

const wiki = (page: Page) => page.frameLocator('iframe[aria-label="TiddlyWiki"]');
const booted = (page: Page) =>
  expect(wiki(page).getByText("This wiki is kept in this browser")).toBeVisible({ timeout: 30_000 });

const addNote = (page: Page, title: string) =>
  wiki(page)
    .locator("html")
    .evaluate((_html, name) => {
      const { $tw } = window as unknown as { $tw: { wiki: { addTiddler: (fields: object) => void } } };
      $tw.wiki.addTiddler({ title: name, text: "note" });
    }, title);

const savedNotes = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open("tiddly-web");
        open.onsuccess = () => {
          const range = IDBKeyRange.bound("files", "files0", false, true);
          const get = open.result.transaction("wiki").objectStore("wiki").getAll(range);
          get.onsuccess = () => resolve(JSON.stringify(get.result));
        };
      }),
  );

test("try-storage: a wiki opens in one tab at a time", async ({ page, context }, info) => {
  test.setTimeout(90_000);
  await page.goto(APP_SHELL_BASE);
  await booted(page);

  const second = await context.newPage();
  await second.goto(APP_SHELL_BASE);
  const elsewhere = { name: "This wiki is open in another tab" };
  await expect(second.getByRole("heading", elsewhere)).toBeVisible({ timeout: 30_000 });
  await expect(second.getByRole("button")).toHaveCount(1);
  await capture(second, {
    name: `try-storage-tabs-01-open-elsewhere-${info.project.name}`,
    expectations: [
      'The page says "This wiki is open in another tab", why, and offers one button, "Use it here".',
      "No site navbar and no wiki; nothing is clipped or scrolls sideways.",
    ],
  });

  await addNote(page, "Written in the first tab");
  await second.getByRole("button", { name: "Use it here" }).click();
  await booted(second);
  await expect(page.getByRole("heading", elsewhere)).toBeVisible();
  await addNote(second, "Written in the second tab");
  await expect.poll(() => savedNotes(second), { timeout: 15_000 }).toContain("Written in the second tab");
  expect(await savedNotes(second)).toContain("Written in the first tab");

  await page.getByRole("button", { name: "Use it here" }).click();
  await booted(page);
  await expect(second.getByRole("heading", elsewhere)).toBeVisible();
  expect(await savedNotes(page)).toContain("Written in the second tab");
});
