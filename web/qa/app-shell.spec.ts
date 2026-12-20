import { expect, test } from "@playwright/test";
import { capture } from "./capture";

// The web app shell (plugins/app-shell.ts) on the Docusaurus site. It runs on
// the wasm core, which the build must have at build/app/core/
// (`bash ../scripts/release/build-web-core.sh build/app/core`).

const wikiBooted = async (page: import("@playwright/test").Page) => {
  const wiki = page.frameLocator('iframe[src*="/app/wiki/"]');
  // The sidebar renders at every width; the story river does not fit a phone.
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

// The dashboard's "Open in web" link. Plain static hosting: no middleware.
test("app-shell: a synced wiki opens at /app/?wiki=", async ({ page }, info) => {
  await page.goto("/app/?wiki=alice/thesis");
  await expect(page.getByRole("heading", { name: "Preparing your workspace" })).toBeVisible();
  await expect(page.locator(".navbar")).toHaveCount(0);
  await capture(page, {
    name: `app-shell-05-wiki-query-${info.project.name}`,
    expectations: ["The app's starting card at /app/?wiki=alice/thesis, with no site navbar."],
  });
});
