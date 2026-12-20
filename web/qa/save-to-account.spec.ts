import { expect, type Page, test } from "@playwright/test";
import { capture } from "./capture";
import { admin, signIn } from "./supabase";

// /try → free account: a signed-in user saves the browser's "Unsaved wiki" to
// their account (src/sync/SaveToAccountBanner.tsx → the sync panel). Needs a
// local Supabase stack (see supabase.ts) and the wasm core at build/app/core/.
test.skip(!process.env.QA_SUPABASE_SERVICE_KEY, "needs a local Supabase stack");

const wiki = (page: Page) => page.frameLocator('iframe[src*="/app/wiki/"]');
const panel = (page: Page) => page.getByRole("dialog", { name: "Sync" });

test("save-to-account: an unsaved wiki moves to a free account", async ({ page }, info) => {
  // The phone layout hides the story river (known issue).
  test.skip(info.project.name === "phone", "the wiki has no phone layout yet");
  const userId = await signIn(page);

  await page.goto("/try/");
  await expect(wiki(page).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  const banner = page.getByRole("status").filter({ hasText: "saved in this browser only" });
  await expect(banner).toBeVisible();
  await capture(page, {
    name: `save-to-account-01-banner-${info.project.name}`,
    expectations: [
      'A bar above the wiki reads "This wiki is saved in this browser only." with a "Save to account" button.',
      'The wiki header reads "Unsaved wiki".',
    ],
  });

  await banner.getByRole("button", { name: "Save to account" }).click();
  await panel(page).getByRole("button", { name: "Create keys" }).click();
  await expect(panel(page).getByText(/[A-Z0-9]{4}(-[A-Z0-9]{4}){7}/)).toBeVisible({ timeout: 30_000 });
  await capture(page, {
    name: `save-to-account-02-recovery-key-${info.project.name}`,
    expectations: [
      "A Sync sheet on the right shows a one-time recovery key in groups of four characters.",
      "Below it are Copy and \"I saved my recovery key\" buttons.",
    ],
  });

  await panel(page).getByRole("button", { name: "I saved my recovery key" }).click();
  await panel(page).getByRole("button", { name: "Turn on sync for this wiki" }).click();
  await expect(panel(page).getByText("Sync is on").first()).toBeVisible({ timeout: 30_000 });
  await expect(banner).toBeHidden();
  const wikis = await admin(`/rest/v1/wikis?select=id&created_by=eq.${userId}`);
  expect(wikis).toHaveLength(1);
  await capture(page, {
    name: `save-to-account-03-saved-${info.project.name}`,
    expectations: [
      "The Sync sheet reads \"Sync is on\", with Sync now and Manage billing buttons.",
      'The "saved in this browser only" bar is gone.',
    ],
  });

  await page.reload();
  await expect(wiki(page).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(3_000);
  await expect(banner).toBeHidden();
  await capture(page, {
    name: `save-to-account-04-after-reload-${info.project.name}`,
    expectations: ["After a reload the wiki opens with no \"saved in this browser only\" bar: it stays linked to the account."],
  });
});
