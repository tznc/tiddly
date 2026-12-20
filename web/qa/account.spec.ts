import { expect, test } from "@playwright/test";
import { capture } from "./capture";
import { admin, signIn } from "./supabase";

test.skip(!process.env.QA_SUPABASE_SERVICE_KEY, "needs a local Supabase stack");

const subscribe = (userId: string, plan: "sync" | "pro") =>
  admin("/rest/v1/entitlements", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      user_id: userId,
      plan,
      status: "active",
      stripe_customer_id: `cus_qa_${userId.slice(0, 8)}`,
      current_period_end: new Date(Date.now() + 12 * 86_400_000).toISOString(),
    }),
  });

const bill = (userId: string, usd: number) =>
  admin("/rest/v1/ai_usage", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      user_id: userId,
      model_id: "claude-sonnet-5-5",
      status: "settled",
      plan: "sync",
      billed_usd: usd,
    }),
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
  await expect(page.getByRole("tab", { name: "Plan and billing" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Plan: Free" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See plans" })).toHaveAttribute("href", "/pricing/");
  await capture(page, {
    name: `account-02-free-${info.project.name}`,
    expectations: [
      "Vertical tabs on the left (a row on phones): Profile, Plan and billing (selected), Hosted AI.",
      "The panel shows Plan: Free, saying Sync and hosted AI need the Sync or Pro plan, with a See plans button.",
    ],
  });

  await page.getByRole("tab", { name: "Hosted AI" }).click();
  await expect(page.getByText("Hosted AI needs the Sync or Pro plan.")).toBeVisible();
  await expect(page).toHaveURL(/#ai$/);
  await capture(page, {
    name: `account-03-free-ai-${info.project.name}`,
    expectations: [
      "The Hosted AI tab is selected; its panel says hosted AI needs Sync or Pro, own keys work, with a See plans button.",
    ],
  });
});

test("account: profile tab", async ({ page }, info) => {
  await signIn(page);
  await page.goto("/account/#profile");
  await expect(page.getByRole("tab", { name: "Profile" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/Signed in as qa-.*@test\.local/)).toBeVisible();
  await capture(page, {
    name: `account-04-profile-${info.project.name}`,
    expectations: ["The Profile tab is selected; its panel shows the signed-in email and a Sign out button."],
  });
});

test("account: Sync plan with AI spend", async ({ page }, info) => {
  const userId = await signIn(page);
  await subscribe(userId, "sync");
  await bill(userId, 3.4);
  await page.goto("/account/");
  await expect(page.getByRole("heading", { name: "Plan: Sync" })).toBeVisible();
  await capture(page, {
    name: `account-05-sync-${info.project.name}`,
    expectations: ["Plan and billing is selected; the panel shows Plan: Sync with a Manage billing button."],
  });

  await page.getByRole("tab", { name: "Hosted AI" }).click();
  await expect(page.getByText("$3.40 of $10.00 this month")).toBeVisible();
  await capture(page, {
    name: `account-06-sync-ai-${info.project.name}`,
    expectations: [
      "Hosted AI is selected; the panel reads $3.40 of $10.00 this month with a reset date and a progress bar about a third full.",
      "A Monthly limit (USD) field with placeholder 10 and a Save button, and a grey hint about tax, $0 and the $10 default.",
    ],
  });

  await page.getByLabel("Monthly limit (USD)").fill("3");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("$3.40 of $3.00 this month")).toBeVisible();
  await expect(page.getByText("You reached your limit.")).toBeVisible();
  await capture(page, {
    name: `account-07-limit-reached-${info.project.name}`,
    fullPage: true,
    expectations: [
      "Hosted AI reads $3.40 of $3.00 this month with a full progress bar.",
      "A red line says the limit is reached, and a grey Saved. line shows under the hint.",
    ],
  });
});
