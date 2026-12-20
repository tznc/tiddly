import { expect, type Page, test } from "@playwright/test";
import { capture } from "./capture";

// /try keeps an "Unsaved wiki" in this browser's IndexedDB (src/web/wiki-storage.ts):
// a note survives a reload without an account. Needs the wasm core at
// build/app/core/ (`bash ../scripts/release/build-web-core.sh build/app/core`).

const NOTE = "Kept in this browser";

const wiki = (page: Page) => page.frameLocator('iframe[src*="/app/wiki/"]');

const savedFiles = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open("tiddly-web");
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("wiki")) return resolve("");
          const get = db.transaction("wiki").objectStore("wiki").get("files");
          get.onsuccess = () => resolve((get.result as string | undefined) ?? "");
        };
        open.onerror = () => resolve("");
      }),
  );

test("try-storage: an unsaved wiki survives a reload", async ({ page }, info) => {
  // The phone layout hides the story river (known issue), so the note cannot be shown there.
  test.skip(info.project.name === "phone", "the wiki has no phone layout yet");

  await page.goto("/try/");
  await expect(wiki(page).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  expect(await savedFiles(page)).not.toContain(NOTE);
  await capture(page, {
    name: `try-storage-01-new-unsaved-wiki-${info.project.name}`,
    expectations: [
      'The wiki header reads "Unsaved wiki" with the GettingStarted tiddler open.',
      "No site navbar; the app fills the page in this theme.",
    ],
  });

  await wiki(page).getByRole("button", { name: "New note" }).click();
  // The new note opens first in the river; its body is the first editor.
  await wiki(page).getByRole("textbox").first().click();
  await page.keyboard.type(NOTE);
  await expect.poll(() => savedFiles(page), { timeout: 15_000 }).toContain(NOTE);
  await capture(page, {
    name: `try-storage-02-note-written-${info.project.name}`,
    expectations: [
      `An "Untitled" tiddler at the top of the river whose body reads "${NOTE}".`,
      'The header still reads "Unsaved wiki".',
    ],
  });

  await page.reload();
  await expect(wiki(page).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  await wiki(page).getByRole("button", { name: "All", exact: true }).click();
  await wiki(page).getByText("Untitled", { exact: true }).first().click();
  await expect(wiki(page).getByText(NOTE).first()).toBeVisible();
  // Let the story river's navigation animation finish before the capture.
  await page.waitForTimeout(1_500);
  await capture(page, {
    name: `try-storage-03-note-after-reload-${info.project.name}`,
    expectations: [
      `After a reload the All list shows "Untitled" with its body "${NOTE}" and "Showing 2 of 2 notes".`,
      'The header reads "Unsaved wiki"; nothing asks the user to sign in or pick a folder.',
    ],
  });
});
