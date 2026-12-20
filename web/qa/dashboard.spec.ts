import { expect, test } from "@playwright/test";
import { capture } from "./capture";
import { admin, signIn } from "./supabase";

test.skip(!process.env.QA_SUPABASE_SERVICE_KEY, "needs a local Supabase stack");

const post = (table: string, rows: unknown) =>
  admin(`/rest/v1/${table}`, { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify(rows) });

const username = (userId: string, prefix: string) =>
  post("usernames", { user_id: userId, username: `${prefix}${userId.slice(0, 6)}` }).then(
    () => `${prefix}${userId.slice(0, 6)}`,
  );

/** A wiki owned by `owner`, shared with `members`, last synced at `syncedAt`. */
const wiki = async (
  owner: string,
  slug: string,
  name: string | null,
  syncedAt: string | null,
  members: [string, string][] = [],
) => {
  const id = crypto.randomUUID();
  await post("wikis", { id, created_by: owner, slug, name, last_sync_id: syncedAt ? 1 : 0 });
  await post(
    "wiki_members",
    [[owner, "owner"], ...members].map(([user_id, role]) => ({ wiki_id: id, user_id, role })),
  );
  if (syncedAt) {
    await post("changes", {
      wiki_id: id,
      sync_id: 1,
      tiddler_key: `\\x${"00".repeat(32)}`,
      device_id: crypto.randomUUID(),
      author_id: owner,
      key_version: 1,
      payload: "\\xab",
      created_at: syncedAt,
    });
  }
};

test("dashboard: no synced wikis", async ({ page }, info) => {
  await signIn(page);
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "No synced wikis yet" })).toBeVisible();
  await capture(page, {
    name: `dashboard-01-empty-${info.project.name}`,
    expectations: [
      "A Dashboard heading, the email with Plan and billing and Sign out links.",
      "One card says No synced wikis yet, with a Download Tiddly button.",
    ],
  });
});

test("dashboard: synced wikis", async ({ page }, info) => {
  const me = await signIn(page);
  await username(me, "me");
  const friend = (
    await admin("/auth/v1/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: `qa-${crypto.randomUUID()}@test.local`, email_confirm: true }),
    })
  ).id as string;
  const friendName = await username(friend, "dana");
  await wiki(me, "thesis", "My Thesis", "2026-12-18T09:00:00Z");
  await wiki(friend, "recipes", "Family recipes", "2026-12-10T09:00:00Z", [[me, "editor"]]);
  await wiki(me, "scratch", null, null);

  await page.goto("/dashboard/");
  const list = page.getByRole("list", { name: "Synced wikis" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByRole("heading")).toHaveText(["My Thesis", "Family recipes", "scratch"]);
  const thesis = list.getByRole("listitem").first();
  await expect(thesis.getByRole("link", { name: "Open in app" })).toHaveAttribute(
    "href",
    /^tiddly:\/\/wiki\/[0-9a-f-]{36}$/,
  );
  await expect(thesis.getByRole("link", { name: "Open in web" })).toHaveAttribute(
    "href",
    /^\/app\/\?wiki=me[0-9a-f]{6}\/thesis$/,
  );
  await expect(list.getByText(`Editor · shared by ${friendName}`, { exact: false })).toBeVisible();
  await capture(page, {
    name: `dashboard-02-wikis-${info.project.name}`,
    expectations: [
      "Three wiki rows, newest first: My Thesis, Family recipes, scratch.",
      "Each row has an Open in app button and an Open in web button.",
      "Family recipes reads Editor · shared by dana…; scratch reads not synced yet.",
    ],
  });
});
