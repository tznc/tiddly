import { type Page, expect, test } from "@playwright/test";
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

test("navigation: the search box lists matching docs and Enter opens every match", async ({ page }, info) => {
  const loaded: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/assets/docs-search/")) loaded.push(request.url());
  });
  await page.goto("/pricing/", { waitUntil: "networkidle" });
  expect(loaded, "the index waits for a search").toEqual([]);
  const box = page.getByRole("searchbox", { name: "Search the docs" });
  await box.fill("recovery key");
  const matches = page.getByRole("list", { name: "Top matches" });
  await expect(matches.getByRole("link").first()).toBeVisible();
  await capture(page, {
    name: `navigation-06-search-${info.project.name}`,
    expectations: [
      "The navbar has a search input holding recovery key, clear of the logo and the other items.",
      "A panel below it lists docs with bold hits and ends with See all results, inside the window.",
    ],
  });
  await box.press("Escape");
  await expect(matches).toHaveCount(0);
  await box.fill("recovery key");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/search\/\?q=recovery%20key$/);
  await expect(page.getByRole("searchbox", { name: "Find a task, widget or field" })).toHaveValue("recovery key");
  const results = page.getByRole("list", { name: "Search results" });
  await expect(results.locator('a[href*="/docs/service/"]').first()).toBeVisible();
  await capture(page, {
    name: `navigation-07-search-page-${info.project.name}`,
    expectations: ["The search page holds the same query and lists its matches with bold hits."],
  });
});

test("navigation: the search box says when nothing matches or the index fails to load", async ({ page }) => {
  await page.goto("/pricing/");
  const box = page.getByRole("searchbox", { name: "Search the docs" });
  const panel = page.getByRole("banner").or(page.getByRole("navigation", { name: "Main" }));
  await page.route("**/assets/docs-search/*.db", (route) => route.abort());
  await box.fill("sync");
  await expect(panel.getByText("Could not load the search index.")).toBeVisible();
  await page.unroute("**/assets/docs-search/*.db");
  await box.fill("no_matching_symbol");
  await expect(panel.getByText("No matching docs.")).toBeVisible();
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

const openNavMenu = async (page: Page, phone: boolean) => {
  if (!phone) return page.getByRole("navigation", { name: "Main" });
  await page.getByRole("button", { name: "Toggle navigation bar" }).click();
  return page.locator(".navbar-sidebar");
};

test("navigation: Pricing sits beside Docs, and Sign in, without a caret, just before Download", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/pricing/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.locator(".navbar__items:not(.navbar__items--right) .navbar__link")).toHaveText(["Docs", "Pricing"]);
  const right = await nav.locator(".navbar__items--right .navbar__link").allTextContents();
  expect(right.indexOf("Sign in")).toBe(right.indexOf("Download") - 1);
  const signIn = nav.getByRole("button", { name: "Sign in", exact: true });
  expect(await signIn.evaluate((el) => getComputedStyle(el, "::after").content)).toBe("none");
});

test("navigation: Sign in offers Google and returns to the dashboard", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  let authorize: URL | undefined;
  await page.route("**/auth/v1/authorize**", (route) => {
    authorize = new URL(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "Google" });
  });
  await page.goto("/pricing/");
  const nav = await openNavMenu(page, phone);
  const signIn = nav.getByRole("button", { name: "Sign in", exact: true });
  await (phone ? signIn.click() : signIn.press("Enter"));
  const google = nav.getByRole("button", { name: "Continue with Google" });
  await expect(google).toBeVisible();
  await capture(page, {
    name: `navigation-04-sign-in-${info.project.name}`,
    expectations: [
      "Sign in is open in the navigation and lists Continue with Google beside a one-colour Google G, legible and unclipped.",
    ],
  });
  await google.click();
  await expect.poll(() => authorize?.searchParams.get("provider")).toBe("google");
  expect(authorize!.searchParams.get("redirect_to")).toBe("http://localhost:3003/dashboard/");
});

test("navigation: a stored session shows Dashboard until supabase-js drops it", async ({ page }, info) => {
  const url = process.env.SUPABASE_URL || "https://pqoldiiespnalbzbjlzy.supabase.co";
  const key = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  await page.goto("/download/");
  await page.evaluate((k) => localStorage.setItem(k, "{}"), key);
  await page.reload();
  const nav = await openNavMenu(page, info.project.name === "phone");
  await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveAttribute("href", "/dashboard/");
  await expect(nav.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  await capture(page, {
    name: `navigation-05-signed-in-${info.project.name}`,
    expectations: ["The navigation shows a Dashboard link where Sign in was."],
  });
  await page.goto("/dashboard/");
  const after = await openNavMenu(page, info.project.name === "phone");
  await expect(after.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});
