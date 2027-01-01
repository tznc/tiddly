import { expect, type Page, test } from "@playwright/test";
import { APP_SHELL_BASE } from "../../../web/src/lib/app-shell";
import { capture } from "./capture";
import { admin, signIn, signInAs } from "./supabase";

const wiki = (page: Page) => page.frameLocator('iframe[src*="/web/wiki/"]');
const savedKeys = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open("tiddly-web");
        open.onsuccess = () => {
          const keys = open.result.transaction("wiki").objectStore("wiki").getAllKeys();
          keys.onsuccess = () => resolve(keys.result.map(String));
        };
      }),
  );
const panel = (page: Page) => page.getByRole("dialog", { name: /^(Save to account|Connect to account|Sync)$/ });
const endFreeSyncHour = (userId: string) =>
  admin(`/rest/v1/sync_rounds?user_id=eq.${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ started_at: new Date(Date.now() - 61 * 60_000).toISOString() }),
  });
const subscribe = (userId: string) =>
  admin("/rest/v1/entitlements", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, status: "active", current_period_end: "2099-01-01T00:00:00Z" }),
  });

test("save-to-account: an unsaved wiki moves to a free account", async ({
  browser,
  page,
  baseURL,
  colorScheme,
  viewport,
}, info) => {
  test.setTimeout(90_000);
  const email = `qa-${crypto.randomUUID()}@test.local`;
  const password = crypto.randomUUID();
  const { id: userId } = await admin("/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  await signInAs(page, email, password);

  await page.goto("/web/");
  await expect(wiki(page).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  const saveButton = wiki(page).getByRole("button", { name: "Save to account" });
  await expect(saveButton).toBeInViewport({ ratio: 1 });
  await expect(wiki(page).getByText("Saved in this browser")).toBeInViewport({ ratio: 1 });
  await capture(page, {
    name: `save-to-account-01-top-bar-${info.project.name}`,
    expectations: [
      'The top bar reads "Saved in this browser" beside a "Save to account" button; no bar above the wiki.',
      'The wiki header reads "Unsaved wiki".',
    ],
  });

  await saveButton.click();
  await panel(page).getByRole("button", { name: "Create keys" }).click();
  const shownKey = panel(page).getByText(/[A-Z0-9]{4}(-[A-Z0-9]{4}){7}/);
  await expect(shownKey).toBeVisible({ timeout: 30_000 });
  const recoveryKey = (await shownKey.textContent())!.trim();
  await capture(page, {
    name: `save-to-account-02-recovery-key-${info.project.name}`,
    expectations: [
      "A Save to account sheet on the right shows a one-time recovery key in groups of four characters.",
      'Below it are Copy and "I saved my recovery key" buttons.',
    ],
  });

  await panel(page).getByRole("button", { name: "I saved my recovery key" }).click();
  await panel(page).getByRole("button", { name: "Save this wiki to your account" }).click();
  await page.waitForURL(/\/web\/\?wiki=/, { timeout: 30_000 });
  const [{ id }] = await admin(`/rest/v1/wikis?select=id&created_by=eq.${userId}`);
  expect(page.url()).toContain(`/web/?wiki=${id}`);
  await expect(wiki(page).getByText("My wiki").first()).toBeVisible({ timeout: 30_000 });
  const waiting = wiki(page).getByRole("button", { name: "Sync: Waiting to sync" });
  await expect(waiting).toBeInViewport({ ratio: 1, timeout: 30_000 });
  await page.waitForTimeout(3_000);
  await expect(saveButton).toBeHidden();
  expect(await savedKeys(page)).toEqual(expect.arrayContaining([`${id}/files`, `${id}/db`, "secrets"]));
  expect(await savedKeys(page)).not.toContain("files");
  expect(
    await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const open = indexedDB.open("tiddly-web");
          open.onsuccess = () => {
            const get = open.result.transaction("wiki").objectStore("wiki").get("secrets");
            get.onsuccess = () => resolve(typeof get.result);
          };
        }),
    ),
  ).toBe("object");
  await capture(page, {
    name: `save-to-account-03-account-wiki-${info.project.name}`,
    expectations: [
      'The page is the account wiki: its header reads "My wiki", not "Unsaved wiki".',
      'The top bar has a "Waiting to sync" button (the save used the free sync of the hour), and no "Save to account" button.',
    ],
  });
  await waiting.click();
  await expect(panel(page).getByText("Waiting for the next free sync")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(wiki(page).getByText("My wiki").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(3_000);
  await expect(saveButton).toBeHidden();

  await page.goto("/web/");
  await expect(wiki(page).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  await expect(saveButton).toBeVisible();
  await capture(page, {
    name: `save-to-account-04-try-starts-fresh-${info.project.name}`,
    expectations: ['/web/ opens a new "Unsaved wiki" with the "Save to account" button again.'],
  });

  await wiki(page).locator(".tb-title").click();
  await wiki(page).getByRole("menu", { name: "Wiki selector" }).getByRole("button", { name: "My wiki" }).click();
  await page.waitForURL(new RegExp(`\\?wiki=${id}`), { timeout: 30_000 });
  await expect(waiting).toBeVisible({ timeout: 30_000 });

  const other = await browser.newPage({ baseURL, colorScheme, viewport, deviceScaleFactor: 1 });
  await signInAs(other, email, password);
  await other.goto(`/web/?wiki=${id}`);
  const connect = wiki(other).getByRole("button", { name: "Connect to account" });
  await expect(connect).toBeVisible({ timeout: 30_000 });
  await capture(other, {
    name: `save-to-account-05-other-browser-${info.project.name}`,
    expectations: ['The top bar reads "Not connected yet" beside a "Connect to account" button.'],
  });
  await connect.click();
  await panel(other).getByRole("button", { name: "I already use sync on another device" }).click();
  await panel(other).getByRole("button", { name: "Use my recovery key instead" }).click();
  await panel(other).getByLabel("Recovery key").fill(recoveryKey);
  await panel(other).getByRole("button", { name: "Restore keys" }).click();
  await expect(panel(other).getByText("Waiting for the next free sync")).toBeVisible({ timeout: 30_000 });
  await endFreeSyncHour(userId);
  await other.reload();
  await expect(wiki(other).getByText("My wiki").first()).toBeVisible({ timeout: 30_000 });
  await expect(connect).toBeHidden();
  await capture(other, {
    name: `save-to-account-06-other-browser-joined-${info.project.name}`,
    expectations: [
      'The second browser shows the account wiki, its header reading "My wiki", with no "Connect to account" button.',
    ],
  });
  await other.close();

  await subscribe(userId);
  await page.reload();
  const synced = wiki(page).getByRole("button", { name: "Sync: Synced" });
  await expect(synced).toBeInViewport({ ratio: 1, timeout: 30_000 });
  await capture(page, {
    name: `save-to-account-07-subscribed-${info.project.name}`,
    expectations: ['After an upgrade the top bar has a "Synced" button with a cloud.'],
  });
  await synced.click();
  await expect(panel(page).getByText("Sync is on")).toBeVisible();
});

const deviceKeys = (page: Page) =>
  page.evaluate(async () => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const store = (await done(indexedDB.open("tiddly-web"))).transaction("wiki").objectStore("wiki");
    const [key, sealed] = await Promise.all([done(store.get("secret-key")), done(store.get("secrets"))]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.iv }, key, sealed.data);
    return Object.keys(JSON.parse(new TextDecoder().decode(plain))).filter((name) => name.startsWith("sync-user-"));
  });

test("save-to-account: signing out in one tab removes the keys for every tab", async ({ page, context }) => {
  await signIn(page);
  await page.goto(APP_SHELL_BASE);
  await wiki(page).getByRole("button", { name: "Save to account" }).click({ timeout: 30_000 });
  await panel(page).getByRole("button", { name: "Create keys" }).click();
  await panel(page).getByRole("button", { name: "I saved my recovery key" }).click({ timeout: 30_000 });
  await panel(page).getByRole("button", { name: "Save this wiki to your account" }).click();
  await page.waitForURL(/\?wiki=/, { timeout: 30_000 });
  await expect(wiki(page).getByText("My wiki").first()).toBeVisible({ timeout: 30_000 });

  const other = await context.newPage();
  await other.goto(APP_SHELL_BASE);
  await expect(wiki(other).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  await other.waitForTimeout(2_000);
  expect(await deviceKeys(other)).toHaveLength(1);

  await page.bringToFront();
  await page.evaluate(() => window.postMessage({ type: "tiddly:open-sync" }, "*"));
  await panel(page).getByRole("button", { name: "Sign out" }).click();
  await expect.poll(() => deviceKeys(page)).toEqual([]);
  await other.bringToFront();
  await other.waitForTimeout(3_000);
  expect(await deviceKeys(other)).toEqual([]);
});
