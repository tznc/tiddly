import { expect, test } from "@playwright/test";
import { capture } from "./capture";

const DOCS_MENU = [
  ["User guide", "/docs/"],
  ["Hosted service", "/docs/service/"],
  ["Plugin guides", "/docs/authoring/"],
  ["Plugin API", "/docs/reference/plugins/"],
  ["Compatibility", "/docs/reference/compatibility/"],
] as const;

test("navigation: one Docs menu holds every docs section", async ({ page }, info) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  if (info.project.name === "phone") {
    await nav.getByRole("button", { name: "Toggle navigation bar" }).click();
    await page.locator(".navbar-sidebar").getByRole("button", { name: "Docs" }).click();
  } else {
    await nav.getByRole("button", { name: "Docs" }).press("Enter");
  }
  const menu = page.locator(info.project.name === "phone" ? ".navbar-sidebar" : ".navbar__item.dropdown");
  for (const [name, href] of DOCS_MENU) {
    const link = menu.getByRole("link", { name, exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", href);
  }
  await capture(page, {
    name: `navigation-01-docs-menu-${info.project.name}`,
    expectations: ["One open Docs menu lists five docs sections, legible on their ground and unclipped."],
  });
});

test("navigation: the footer leads to the product, docs, plugins and community", async ({ page }, info) => {
  await page.goto("/pricing/");
  const footer = page.getByRole("contentinfo");
  for (const title of ["Product", "Docs", "Plugins", "Community"]) {
    await expect(footer.getByText(title, { exact: true })).toBeVisible();
  }
  await expect(footer.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/download/");
  await expect(footer.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing/");
  const title = await footer.getByText("Product", { exact: true }).boundingBox();
  const copyright = await footer.getByText("Tiddly", { exact: false }).last().boundingBox();
  expect(Math.abs(title!.x - copyright!.x), "copyright aligns with the first column").toBeLessThan(2);
  await footer.scrollIntoViewIfNeeded();
  await capture(page, {
    name: `navigation-02-footer-${info.project.name}`,
    expectations: [
      "The footer has Product, Docs, Plugins and Community groups of similar height, spread across the width.",
      "The copyright line starts at the same left edge as the first group.",
    ],
  });
});

test("navigation: a missing page offers search, docs and home", async ({ page }, info) => {
  await page.goto("/no-such-page/");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("This page doesn’t exist");
  await expect(main.getByRole("link", { name: "Search the docs" })).toHaveAttribute("href", "/search/");
  await expect(main.getByRole("link", { name: "Read the docs" })).toHaveAttribute("href", "/docs/");
  await expect(main.getByRole("link", { name: "Go to the homepage" })).toHaveAttribute("href", "/");
  await capture(page, {
    name: `navigation-03-not-found-${info.project.name}`,
    expectations: ["A short heading, one sentence and three ways onward, aligned left with no overlap."],
  });
});
