import { expect, test } from "@playwright/test";
import { capture } from "./capture";
import { admin, signIn } from "./supabase";

test.skip(!process.env.QA_SUPABASE_SERVICE_KEY, "needs a local Supabase stack");

const subscribe = (userId: string, plan: "sync" | "pro") =>
  admin("/rest/v1/entitlements", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      user_id: userId, plan, status: "active", stripe_customer_id: `cus_qa_${userId.slice(0, 8)}`,
      current_period_end: new Date(Date.now() + 12 * 86_400_000).toISOString(),
    }),
  });

const bill = (userId: string, usd: number) =>
  admin("/rest/v1/ai_usage", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({ user_id: userId, model_id: "claude-sonnet-5-5", status: "settled", plan: "sync", billed_usd: usd }),
  });

test("account: signed out", async ({ page }, info) => {
  await page.goto("/account/");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await capture(page, {
    name: `account-01-signed-out-${info.project.name}`,
    expectations: ["An Account heading over one card titled Sign in, with a primary Continue with Google button."],
  });
});

test("account: free plan", async ({ page }, info) => {
  await signIn(page);
  await page.goto("/account/");
  await expect(page.getByRole("heading", { name: "Plan: Free" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See plans" })).toHaveAttribute("href", "/pricing/");
  await expect(page.getByRole("heading", { name: "Hosted AI" })).toHaveCount(0);
  await capture(page, {
    name: `account-02-free-${info.project.name}`,
    expectations: [
      "The signed-in email and a Sign out link sit under the heading.",
      "One card, Plan: Free, says Sync and hosted AI need the Sync or Pro plan, with a See plans button. No Hosted AI card.",
    ],
  });
});

test("account: Sync plan with AI spend", async ({ page }, info) => {
  const userId = await signIn(page);
  await subscribe(userId, "sync");
  await bill(userId, 3.4);
  await page.goto("/account/");
  await expect(page.getByRole("heading", { name: "Plan: Sync" })).toBeVisible();
  await expect(page.getByText("$3.40 of $10.00 this month")).toBeVisible();
  await capture(page, {
    name: `account-03-sync-${info.project.name}`,
    expectations: [
      "Plan: Sync card with a Manage billing button.",
      "Hosted AI card reads $3.40 of $10.00 this month with a reset date, and a progress bar about a third full.",
      "A Monthly limit (USD) field with placeholder 10 and a Save button, and a grey hint about tax, $0 and the $10 default.",
    ],
  });

  await page.getByLabel("Monthly limit (USD)").fill("3");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("$3.40 of $3.00 this month")).toBeVisible();
  await expect(page.getByText("You reached your limit.")).toBeVisible();
  await capture(page, {
    name: `account-04-limit-reached-${info.project.name}`,
    fullPage: true,
    expectations: [
      "Hosted AI reads $3.40 of $3.00 this month with a full progress bar.",
      "A red line says the limit is reached, and a grey Saved. line shows under the hint.",
    ],
  });
});
