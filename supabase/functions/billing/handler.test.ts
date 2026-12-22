import { assertEquals } from "jsr:@std/assert@1";
import { type BillingDeps, handleBilling } from "./handler.ts";

const USER = { id: "00000000-0000-0000-0000-0000000000a1", email: "a@test.local" };
const CONFIG = { returnUrl: "https://tiddly.app/dashboard" };
const SYNC_MONTHLY = { action: "checkout", plan: "sync", interval: "month" };

const fakeDeps = (existingCustomer: string | null) => {
  const calls: string[] = [];
  const deps: BillingDeps = {
    findCustomer: (userId) => {
      calls.push(`find:${userId}`);
      return Promise.resolve(existingCustomer);
    },
    priceForLookupKey: (key) => {
      calls.push(`price:${key}`);
      return Promise.resolve(key === "team_monthly" ? null : `price_${key}`);
    },
    createCustomer: (user) => {
      calls.push(`create:${user.id}`);
      return Promise.resolve("cus_new");
    },
    createCheckout: (args) => {
      calls.push(`checkout:${args.customer}:${args.priceId}+${args.usagePriceId}:${args.userId}`);
      return Promise.resolve("https://checkout.stripe.test/s");
    },
    createPortal: (args) => {
      calls.push(`portal:${args.customer}`);
      return Promise.resolve("https://billing.stripe.test/p");
    },
  };
  return { deps, calls };
};

Deno.test("checkout creates a customer once and tags the subscription with the user", async () => {
  const { deps, calls } = fakeDeps(null);
  assertEquals(await handleBilling(SYNC_MONTHLY, USER, CONFIG, deps), {
    status: 200,
    url: "https://checkout.stripe.test/s",
  });
  assertEquals(calls, [
    "price:sync_monthly",
    "price:ai_usage",
    `find:${USER.id}`,
    `create:${USER.id}`,
    `checkout:cus_new:price_sync_monthly+price_ai_usage:${USER.id}`,
  ]);
});

Deno.test("checkout reuses an existing customer", async () => {
  const { deps, calls } = fakeDeps("cus_old");
  await handleBilling({ action: "checkout", plan: "pro", interval: "year" }, USER, CONFIG, deps);
  assertEquals(calls, [
    "price:pro_yearly",
    "price:ai_usage",
    `find:${USER.id}`,
    `checkout:cus_old:price_pro_yearly+price_ai_usage:${USER.id}`,
  ]);
});

Deno.test("portal opens for an existing customer", async () => {
  const { deps } = fakeDeps("cus_old");
  assertEquals(await handleBilling({ action: "portal" }, USER, CONFIG, deps), {
    status: 200,
    url: "https://billing.stripe.test/p",
  });
});

Deno.test("portal without a customer is not found", async () => {
  const { deps, calls } = fakeDeps(null);
  assertEquals(await handleBilling({ action: "portal" }, USER, CONFIG, deps), {
    status: 404,
    error: "no subscription to manage",
  });
  assertEquals(calls, [`find:${USER.id}`]);
});

Deno.test("unknown actions are rejected", async () => {
  const { deps } = fakeDeps(null);
  assertEquals(await handleBilling({ action: "refund" }, USER, CONFIG, deps), { status: 400, error: "unknown action" });
});

Deno.test("checkout needs a known plan and interval", async () => {
  const { deps, calls } = fakeDeps(null);
  for (const body of [
    { action: "checkout", plan: "team", interval: "month" },
    { action: "checkout", plan: "sync", interval: "week" },
  ]) {
    assertEquals(await handleBilling(body, USER, CONFIG, deps), {
      status: 400,
      error: "choose sync or pro, monthly or yearly",
    });
  }
  assertEquals(calls, []);
});

Deno.test("checkout fails clearly when Stripe has no price for the lookup key", async () => {
  const { deps } = fakeDeps(null);
  const missing = { ...deps, priceForLookupKey: () => Promise.resolve(null) };
  assertEquals(await handleBilling(SYNC_MONTHLY, USER, CONFIG, missing), {
    status: 404,
    error: "no price for sync_monthly",
  });
});

Deno.test("a checkout without a plan is Sync monthly, as older desktop builds send", async () => {
  const { deps, calls } = fakeDeps("cus_old");
  await handleBilling({ action: "checkout" }, USER, CONFIG, deps);
  assertEquals(calls[0], "price:sync_monthly");
});

Deno.test("checkout fails clearly when Stripe has no ai_usage price", async () => {
  const { deps } = fakeDeps(null);
  const missing = {
    ...deps,
    priceForLookupKey: (key: string) => Promise.resolve(key === "ai_usage" ? null : `price_${key}`),
  };
  assertEquals(await handleBilling(SYNC_MONTHLY, USER, CONFIG, missing), {
    status: 404,
    error: "no price for ai_usage",
  });
});

Deno.test("a listed test account gets the coupon at checkout", async () => {
  const seen: (string | undefined)[] = [];
  const deps = {
    ...fakeDeps("cus_1").deps,
    createCheckout: (args: { couponId?: string }) => (seen.push(args.couponId), Promise.resolve("u")),
  };
  const config = { ...CONFIG, testCoupon: { emails: ["a@test.local"], couponId: "coupon_free" } };
  await handleBilling(SYNC_MONTHLY, USER, config, deps);
  await handleBilling(SYNC_MONTHLY, { ...USER, email: "other@test.local" }, config, deps);
  await handleBilling(SYNC_MONTHLY, USER, { ...config, testCoupon: { emails: ["a@test.local"], couponId: "" } }, deps);
  await handleBilling(SYNC_MONTHLY, { id: USER.id }, config, deps);
  assertEquals(seen, ["coupon_free", undefined, undefined, undefined]);
});
