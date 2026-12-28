import { expect, test } from "@playwright/test";
import { capture } from "./capture";

test("docs: each page shows when it last changed", async ({ page }, info) => {
  await page.goto("/docs/service/sync/");
  const updated = page.getByText(/^Last updated on/);
  await expect(updated.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
  await updated.scrollIntoViewIfNeeded();
  await capture(page, {
    name: `docs-updated-${info.project.name}`,
    expectations: [
      "Under the article, 'Last updated on' and a date sit beside or below the two links, with no overlap.",
    ],
  });
});
