import { expect, test } from "@playwright/test";
import { capture } from "./capture";

test("pricing: monthly and yearly plans", async ({ page }, info) => {
  await page.goto("/pricing/");
  const plans = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 2 }) });
  await expect(plans.getByRole("heading", { level: 2 })).toHaveText(["Free", "Sync", "Pro"]);
  await expect(page.getByText("$5 / month")).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose Sync" })).toBeVisible();
  await capture(page, {
    name: `pricing-01-monthly-${info.project.name}`,
    fullPage: true,
    expectations: [
      "Three plan cards, Free, Sync and Pro, side by side on desktop and stacked on the phone.",
      "Monthly is pressed. Prices read $0, $5 / month and $12 / month.",
      "Free has a Download button, Sync and Pro have Choose buttons, and a grey note about tax and per-token AI sits below.",
    ],
  });

  await page.getByRole("button", { name: "Yearly" }).click();
  await expect(page.getByText("$48 / year")).toBeVisible();
  await expect(page.getByText("$120 / year")).toBeVisible();
  await capture(page, {
    name: `pricing-02-yearly-${info.project.name}`,
    expectations: ["Yearly is pressed. Sync reads $48 / year and Pro reads $120 / year."],
  });
});
