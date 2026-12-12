import { expect, test } from "@playwright/test";
import { capture } from "./capture";

test("home: the holding page", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A TiddlyWiki app for your notes folder");
  await expect(page.getByRole("link", { name: "Install Tiddly" })).toBeVisible();
  await capture(page, {
    name: `home-01-hero-${info.project.name}`,
    expectations: [
      "The navbar shows the kitten icon and the lowercase tiddly wordmark.",
      "The h1, the sub-line and two buttons start on one left line; the primary button is plum.",
      "The ground is paper in light and night navy in dark, with no lavender ground.",
    ],
  });
});

test("docs: the overview page", async ({ page }, info) => {
  await page.goto("/docs/");
  await expect(page.getByRole("heading", { level: 1, name: "Tiddly" })).toBeVisible();
  await capture(page, {
    name: `docs-01-overview-${info.project.name}`,
    expectations: [
      "Headings are in Gabarito and body text in Figtree.",
      "The active sidebar item sits on the soft lavender row.",
    ],
  });
});
