import { expect, test } from "@playwright/test";
import { APP_SHELL_BASE } from "../../../web/src/lib/app-shell";
import { capture } from "./capture";

const wikiBooted = async (page: import("@playwright/test").Page) => {
  const wiki = page.frameLocator('iframe[src*="/app/wiki/"]');
  await expect(wiki.getByText("Zettelkasten", { exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });
};
for (const path of ["/try/", "/settings/", "/app/"]) {
  const slug = path.replaceAll("/", "") || "root";
  test(`app-shell: ${path}`, async ({ page }, info) => {
    await page.goto(path);
    await wikiBooted(page);
    await expect(page.locator(`link[rel=stylesheet][href="/app/app.css"]`)).toHaveCount(1);
    await expect(page.locator(".navbar")).toHaveCount(0);
    await capture(page, {
      name: `app-shell-0${["/try/", "/settings/", "/app/"].indexOf(path) + 1}-${slug}-${info.project.name}`,
      expectations: [
        "The in-memory wiki with its sidebar and the GettingStarted tiddler open, with no site navbar or footer.",
        "The wiki uses the app's fonts and colours for this theme, with no clipped text.",
      ],
    });
  });
}

test("app-shell: docs keep the site styles after visiting the app", async ({ page }, info) => {
  await page.goto("/try/");
  await wikiBooted(page);
  await page.goto("/docs/");
  await expect(page.locator(`link[href="/app/app.css"]`)).toHaveCount(0);
  await expect(page.locator(".navbar")).toBeVisible();
  await capture(page, {
    name: `app-shell-04-docs-unaffected-${info.project.name}`,
    expectations: ["The docs page with the site navbar, sidebar and Infima styles, no Tailwind reset."],
  });
});

test("app-shell: a link to an account wiki asks a signed-out visitor to sign in", async ({ page }, info) => {
  await page.goto(`${APP_SHELL_BASE}?wiki=alice/thesis`);
  await expect(page.getByRole("heading", { name: "Sign in to open alice/thesis" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button")).toHaveText("Continue with Google");
  await expect(page.locator(".navbar")).toHaveCount(0);
  await capture(page, {
    name: `app-shell-05-wiki-link-signed-out-${info.project.name}`,
    expectations: [
      'The page says "Sign in to open alice/thesis" with one button, "Continue with Google", and no site navbar.',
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
