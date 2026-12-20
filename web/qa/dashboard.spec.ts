import { expect, type Page, test } from "@playwright/test";
import { capture } from "./capture";

// Runs against a local Supabase stack: build with SUPABASE_URL and SUPABASE_ANON_KEY set to it,
// and pass QA_SUPABASE_SERVICE_KEY so the spec can create users and their plans.
const url = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY;
const service = process.env.QA_SUPABASE_SERVICE_KEY;
test.skip(!url || !anon || !service, "needs a local Supabase stack");

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${url}${path}`, {
    ...init,
    headers: { apikey: service!, authorization: `Bearer ${service}`, "content-type": "application/json", ...init.headers },
  }).then(async (res) => {
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  });

/** A new user with a session in the page's storage, so the dashboard opens signed in. */
const signIn = async (page: Page) => {
  const email = `qa-${crypto.randomUUID()}@test.local`;
  const password = crypto.randomUUID();
  const user = await admin("/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const session = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anon!, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  }).then((res) => res.json());
  const key = `sb-${new URL(url!).hostname.split(".")[0]}-auth-token`;
  await page.addInitScript(([k, v]) => localStorage.setItem(k!, v!), [key, JSON.stringify(session)] as const);
  return user.id as string;
};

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

test("dashboard: signed out", async ({ page }, info) => {
  await page.goto("/dashboard/");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await capture(page, {
    name: `dashboard-01-signed-out-${info.project.name}`,
    expectations: ["A Dashboard heading over one card titled Sign in, with a primary Continue with Google button."],
  });
});

test("dashboard: free plan", async ({ page }, info) => {
  await signIn(page);
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Plan: Free" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See plans" })).toHaveAttribute("href", "/pricing/");
  await expect(page.getByRole("heading", { name: "Hosted AI" })).toHaveCount(0);
  await capture(page, {
    name: `dashboard-02-free-${info.project.name}`,
    expectations: [
      "The signed-in email and a Sign out link sit under the heading.",
      "One card, Plan: Free, says Sync and hosted AI need the Sync or Pro plan, with a See plans button. No Hosted AI card.",
    ],
  });
});

test("dashboard: Sync plan with AI spend", async ({ page }, info) => {
  const userId = await signIn(page);
  await subscribe(userId, "sync");
  await bill(userId, 3.4);
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Plan: Sync" })).toBeVisible();
  await expect(page.getByText("$3.40 of $10.00 this month")).toBeVisible();
  await capture(page, {
    name: `dashboard-03-sync-${info.project.name}`,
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
    name: `dashboard-04-limit-reached-${info.project.name}`,
    fullPage: true,
    expectations: [
      "Hosted AI reads $3.40 of $3.00 this month with a full progress bar.",
      "A red line says the limit is reached, and a grey Saved. line shows under the hint.",
    ],
  });
});
