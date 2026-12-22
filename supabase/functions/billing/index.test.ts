import { assertEquals } from "jsr:@std/assert@1";
import { checkoutSessionParams, handleRequest } from "./index.ts";
import type { BillingDeps } from "./handler.ts";

const deps: BillingDeps = {
  findCustomer: () => Promise.resolve("cus_1"),
  priceForLookupKey: (key) => Promise.resolve(`price_${key}`),
  createCustomer: () => Promise.resolve("cus_1"),
  createCheckout: () => Promise.resolve("https://checkout.stripe.test/s"),
  createPortal: () => Promise.resolve("https://billing.stripe.test/p"),
};
const config = { returnUrl: "https://tiddly.app/dashboard" };
const getUser = (authorization: string) =>
  Promise.resolve(authorization === "Bearer good" ? { id: "u1", email: "u@test.local" } : null);

const post = (body: unknown, authorization?: string) =>
  new Request("http://localhost/billing", {
    method: "POST",
    body: JSON.stringify(body),
    headers: authorization ? { authorization } : {},
  });

Deno.test("rejects requests without a valid user", async () => {
  assertEquals((await handleRequest(post({ action: "checkout" }), { getUser, config, deps })).status, 401);
  assertEquals(
    (await handleRequest(post({ action: "checkout" }, "Bearer bad"), { getUser, config, deps })).status,
    401,
  );
});

Deno.test("returns the checkout url with CORS headers", async () => {
  const res = await handleRequest(post({ action: "checkout", plan: "sync", interval: "month" }, "Bearer good"), {
    getUser,
    config,
    deps,
  });
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("access-control-allow-origin"), "*");
  assertEquals(await res.json(), { url: "https://checkout.stripe.test/s" });
});

Deno.test("answers CORS preflight", async () => {
  const res = await handleRequest(new Request("http://localhost/billing", { method: "OPTIONS" }), {
    getUser,
    config,
    deps,
  });
  assertEquals(res.status, 200);
});

Deno.test("checkout sells the plan and metered AI on one flexible-mode subscription", () => {
  const params = checkoutSessionParams({
    customer: "cus_1",
    userId: "u1",
    priceId: "price_pro_yearly",
    usagePriceId: "price_ai",
    returnUrl: "https://tiddly.app/account",
  });
  assertEquals(params.line_items, [{ price: "price_pro_yearly", quantity: 1 }, { price: "price_ai" }]);
  assertEquals(params.subscription_data, { metadata: { user_id: "u1" }, billing_mode: { type: "flexible" } });
  assertEquals(params.success_url, "https://tiddly.app/account?checkout=success");
});

Deno.test("checkout applies the test coupon and still collects a card", () => {
  const base = {
    customer: "cus_1",
    userId: "u1",
    priceId: "price_1",
    usagePriceId: "price_ai",
    returnUrl: "https://tiddly.app/account",
  };
  const params = checkoutSessionParams({ ...base, couponId: "coupon_free" });
  assertEquals(params.discounts, [{ coupon: "coupon_free" }]);
  assertEquals(params.payment_method_collection, "always");
  assertEquals(params.success_url, "https://tiddly.app/account?checkout=success");
  assertEquals(checkoutSessionParams(base).discounts, undefined);
});
