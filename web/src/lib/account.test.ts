import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AccountClient,
  checkoutReturn,
  loadAiSummary,
  openBillingPortal,
  parseSpendLimit,
  saveSpendLimit,
  startCheckout,
} from "./account.ts";

const fakeClient = (answers: Record<string, { data?: unknown; error?: unknown }>) => {
  const calls: unknown[] = [];
  const answer = (name: string) => ({ data: answers[name]?.data ?? null, error: answers[name]?.error ?? null });
  const client: AccountClient = {
    functions: {
      invoke: (name, { body }) => {
        calls.push([name, body]);
        return Promise.resolve(answer(name));
      },
    },
    rpc: (name, args) => {
      calls.push([name, args]);
      return Promise.resolve(answer(name));
    },
  };
  return { client, calls };
};

test("checkout asks billing for the plan and interval and returns the Stripe URL", async () => {
  const { client, calls } = fakeClient({ billing: { data: { url: "https://checkout.stripe.test/s" }, error: null } });
  assert.equal(await startCheckout(client, "pro", "year"), "https://checkout.stripe.test/s");
  assert.deepEqual(calls, [["billing", { action: "checkout", plan: "pro", interval: "year" }]]);
});

test("the portal asks billing for the portal URL", async () => {
  const { client, calls } = fakeClient({ billing: { data: { url: "https://billing.stripe.test/p" }, error: null } });
  assert.equal(await openBillingPortal(client), "https://billing.stripe.test/p");
  assert.deepEqual(calls, [["billing", { action: "portal" }]]);
});

test("billing errors carry the function's message", async () => {
  const context = new Response(JSON.stringify({ error: "no subscription to manage" }), { status: 404 });
  const { client } = fakeClient({ billing: { data: null, error: { context } } });
  await assert.rejects(openBillingPortal(client), /no subscription to manage/);
});

test("billing errors without a message fall back to a plain one", async () => {
  const { client } = fakeClient({ billing: { data: null, error: new Error("boom") } });
  await assert.rejects(startCheckout(client, "sync", "month"), /Could not start checkout/);
});

test("the AI summary reads ai_usage_summary into numbers and a date", async () => {
  const row = {
    plan: "sync",
    billed_usd: "1.25",
    spend_limit_usd: "10",
    included_usd: "0",
    resets_at: "2027-01-05T00:00:00+00:00",
  };
  const { client } = fakeClient({ ai_usage_summary: { data: [row], error: null } });
  assert.deepEqual(await loadAiSummary(client), {
    plan: "sync",
    billedUsd: 1.25,
    spendLimitUsd: 10,
    includedUsd: 0,
    resetsAt: new Date("2027-01-05T00:00:00Z"),
  });
});

test("the free plan has no limit and no reset date", async () => {
  const row = { plan: "free", billed_usd: 0, spend_limit_usd: null, included_usd: null, resets_at: null };
  const { client } = fakeClient({ ai_usage_summary: { data: [row], error: null } });
  assert.deepEqual(await loadAiSummary(client), {
    plan: "free",
    billedUsd: 0,
    spendLimitUsd: null,
    includedUsd: 0,
    resetsAt: null,
  });
});

test("spend limits: empty is the default, zero and decimals are allowed, the rest is refused", () => {
  assert.equal(parseSpendLimit(""), null);
  assert.equal(parseSpendLimit("  "), null);
  assert.equal(parseSpendLimit("0"), 0);
  assert.equal(parseSpendLimit("$25.50"), 25.5);
  assert.throws(() => parseSpendLimit("-1"), /zero or more/);
  assert.throws(() => parseSpendLimit("ten"), /zero or more/);
});

test("saving a spend limit calls ai_set_spend_limit", async () => {
  const { client, calls } = fakeClient({});
  await saveSpendLimit(client, "0");
  await saveSpendLimit(client, "");
  assert.deepEqual(calls, [
    ["ai_set_spend_limit", { p_limit_usd: 0 }],
    ["ai_set_spend_limit", { p_limit_usd: null }],
  ]);
});

test("checkout return reads the ?checkout= flag Stripe comes back with", () => {
  assert.equal(checkoutReturn("?checkout=success"), "success");
  assert.equal(checkoutReturn("?checkout=cancel"), "cancel");
  assert.equal(checkoutReturn("?checkout=other"), null);
  assert.equal(checkoutReturn(""), null);
});
