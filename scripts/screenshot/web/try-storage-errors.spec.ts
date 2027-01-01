import { expect, type Page, test } from "@playwright/test";
import { APP_SHELL_BASE } from "../../../web/src/lib/app-shell";
import { capture } from "./capture";

const savedWiki = (page: Page, next?: string) =>
  page.evaluate(
    (value) =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open("tiddly-web");
        open.onsuccess = () => {
          const store = open.result.transaction("wiki", "readwrite").objectStore("wiki");
          if (value) store.put(value, "files");
          const range = IDBKeyRange.bound("files", "files0", false, true);
          store.getAll(range).onsuccess = (event) =>
            resolve(
              (event.target as IDBRequest<unknown[]>).result
                .map((record) => (typeof record === "string" ? record : JSON.stringify(record)))
                .join("\n"),
            );
        };
      }),
    next,
  );

test("try-storage: a full or damaged browser store never costs the user a wiki", async ({ page, baseURL }, info) => {
  const wiki = page.frameLocator('iframe[aria-label="TiddlyWiki"]').getByText("This wiki is kept in this browser");
  const downloadCopy = async () => {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download a copy" }).click();
    return (await download).suggestedFilename();
  };
  const shot = (name: string, says: string) =>
    capture(page, { name: `try-storage-errors-${name}-${info.project.name}`, expectations: [says] });
  const devtools = await page.context().newCDPSession(page);
  const origin = new URL(baseURL!).origin;

  await devtools.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1000 });
  await page.goto(APP_SHELL_BASE);
  await expect(wiki).toBeVisible({ timeout: 30_000 });
  const warning = page.getByText("Your last changes are not saved");
  await expect(warning).toBeVisible();
  await shot("01-not-saved", 'The wiki, and a message: "Your last changes are not saved", why, "Download a copy".');
  expect(await downloadCopy()).toMatch(/^tiddly-wiki-.*\.zip$/);
  await devtools.send("Storage.overrideQuotaForOrigin", { origin });
  await expect(warning).toBeHidden({ timeout: 15_000 });
  expect(await savedWiki(page)).toContain("This wiki is kept in this browser");

  const damaged = '{"tiddlers/Kept.tid": "dam';
  await savedWiki(page, damaged);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Tiddly could not open this wiki" })).toBeVisible({ timeout: 30_000 });
  await shot("02-not-opened", '"Tiddly could not open this wiki", why, "Try again" and "Download a copy"; no wiki.');
  expect(await downloadCopy()).toMatch(/^tiddly-wiki-.*\.txt$/);
  expect(await savedWiki(page)).toContain(damaged);
});
