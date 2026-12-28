import { expect, test } from "@playwright/test";
import { capture } from "./capture";

test("docs: each page links to its Markdown copy", async ({ page, request }, info) => {
  await page.goto("/docs/guides/import-tiddlers/");
  const link = page.getByRole("link", { name: "View as Markdown" });
  await expect(link).toHaveAttribute("href", "/docs/guides/import-tiddlers.md");
  const copy = await request.get("/docs/guides/import-tiddlers.md");
  expect(await copy.text()).toMatch(/^# /);
  await link.scrollIntoViewIfNeeded();
  await capture(page, {
    name: `docs-markdown-${info.project.name}`,
    expectations: [
      "Under the article, a 'View as Markdown' button sits in one row with 'Edit this page', with no overlap.",
    ],
  });
});
