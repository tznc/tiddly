import { expect, test } from "@playwright/test";
import { APP_SHELL_BASE } from "../../../web/src/lib/app-shell";
import { capture } from "./capture";

const wikiBooted = async (page: import("@playwright/test").Page) => {
  const wiki = page.frameLocator('iframe[src*="/web/wiki/"]');
  await expect(wiki.getByText("Zettelkasten", { exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });
};
for (const path of ["/web/", "/settings/"]) {
  const slug = path.replaceAll("/", "") || "root";
  test(`app-shell: ${path}`, async ({ page }, info) => {
    await page.goto(path);
    await wikiBooted(page);
    await expect(page.locator(`link[rel=stylesheet][href="/web/app.css"]`)).toHaveCount(1);
    await expect(page.locator(".navbar")).toHaveCount(0);
    await capture(page, {
      name: `app-shell-0${["/web/", "/settings/"].indexOf(path) + 1}-${slug}-${info.project.name}`,
      expectations: [
        "The in-memory wiki with its sidebar and the GettingStarted tiddler open, with no site navbar or footer.",
        "The wiki uses the app's fonts and colours for this theme, with no clipped text.",
      ],
    });
  });
}

test("app-shell: a form in the wiki saves an event", async ({ page }) => {
  await page.goto("/web/");
  await wikiBooted(page);
  const wiki = page.frameLocator('iframe[src*="/web/wiki/"]');
  await wiki.getByRole("button", { name: "Calendar view" }).click();
  await wiki.getByRole("button", { name: "New event" }).click();
  const dialog = wiki.getByRole("dialog");
  await dialog.getByLabel("Title").fill("Team sync");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(wiki.getByText("Team sync")).toBeVisible();
});

for (const [name, text] of [
  ["a note", `<form action="https://example.com/"><button>Send</button></form>`],
  ["a page in a note", `<iframe srcdoc="<form action='https://example.com/'><button>Send</button></form>"/>`],
]) {
  test(`app-shell: a form in ${name} sends nothing and keeps the wiki`, async ({ page }) => {
    const sent: string[] = [];
    await page.route("https://example.com/**", (route) => {
      sent.push(route.request().url());
      return route.abort();
    });
    await page.goto("/web/");
    await wikiBooted(page);
    const wiki = page.frameLocator('iframe[src*="/web/wiki/"]');
    await wiki.locator("body").evaluate((_, formText) => {
      const { $tw } = window as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } };
      $tw.wiki.addTiddler({ title: "Form", text: formText, "tiddly-editor-skip": "yes" });
      $tw.wiki.addTiddler({ title: "$:/StoryList", list: "Form" });
    }, text);
    const note = wiki.locator('[data-tiddler-title="Form"]');
    const form = name === "a note" ? note : note.frameLocator("iframe");
    await form.getByRole("button", { name: "Send" }).click();
    await page.waitForTimeout(1000);
    await expect(form.getByRole("button", { name: "Send" })).toBeVisible();
    expect(sent).toEqual([]);
  });
}

test("app-shell: docs keep the site styles after visiting the app", async ({ page }, info) => {
  await page.goto("/web/");
  await wikiBooted(page);
  await page.goto("/docs/");
  await expect(page.locator(`link[href="/web/app.css"]`)).toHaveCount(0);
  await expect(page.locator(".navbar")).toBeVisible();
  await capture(page, {
    name: `app-shell-04-docs-unaffected-${info.project.name}`,
    expectations: ["The docs page with the site navbar, sidebar and Infima styles, no Tailwind reset."],
  });
});

for (const path of ["/try/", "/app/"]) {
  test(`app-shell: ${path} is not found`, async ({ page }) => {
    expect((await page.goto(path))?.status()).toBe(404);
  });
}

test("app-shell: a link to an account wiki asks a signed-out visitor to sign in", async ({ page }, info) => {
  await page.goto(`${APP_SHELL_BASE}?wiki=alice/thesis`);
  await expect(page.getByRole("heading", { name: "Sign in to open alice/thesis" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button")).toHaveText("Continue with Google");
  await expect(page.locator(".navbar")).toHaveCount(0);
  await capture(page, {
    name: `app-shell-05-wiki-link-signed-out-${info.project.name}`,
    expectations: [
      'The page says "Sign in to open alice/thesis" with one button, "Continue with Google" with the Google icon on a disc, and no site navbar.',
    ],
  });
});

test("app-shell: a wiki link says when the account cannot be reached, and tries again", async ({ page }, info) => {
  await page.route("**/rest/v1/rpc/my_wikis", (route) => route.abort());
  await page.goto(`${APP_SHELL_BASE}?wiki=alice/thesis`);
  await expect(page.getByRole("heading", { name: "Tiddly cannot reach your account" })).toBeVisible({
    timeout: 30_000,
  });
  await capture(page, {
    name: `app-shell-06-wiki-link-unreachable-${info.project.name}`,
    expectations: ['The page says "Tiddly cannot reach your account", why, and offers "Try again".'],
  });
  await page.unroute("**/rest/v1/rpc/my_wikis");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to open alice/thesis" })).toBeVisible();
});

test("app-shell: an address that names no wiki does not open a blank one", async ({ page }, info) => {
  await page.goto(`${APP_SHELL_BASE}?wiki=nope`);
  await expect(page.getByRole("heading", { name: "This wiki is not in this browser" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator("iframe")).toHaveCount(0);
  await capture(page, {
    name: `app-shell-07-wiki-link-not-here-${info.project.name}`,
    expectations: ['The page says "This wiki is not in this browser" with a "See your wikis" button and no wiki.'],
  });
});
