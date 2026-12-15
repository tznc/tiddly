import { assertEquals } from "jsr:@std/assert@1";
import { handleRequest } from "./index.ts";
import type { BillingDeps } from "./handler.ts";

const deps: BillingDeps = {
  findCustomer: () => Promise.resolve("cus_1"),
  createCustomer: () => Promise.resolve("cus_1"),
  createCheckout: () => Promise.resolve("https://checkout.stripe.test/s"),
  createPortal: () => Promise.resolve("https://billing.stripe.test/p"),
};
const config = { priceId: "price_sync", returnUrl: "https://tiddly.app/billing/done" };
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
  assertEquals((await handleRequest(post({ action: "checkout" }, "Bearer bad"), { getUser, config, deps })).status, 401);
});

Deno.test("returns the checkout url with CORS headers", async () => {
  const res = await handleRequest(post({ action: "checkout" }, "Bearer good"), { getUser, config, deps });
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("access-control-allow-origin"), "*");
  assertEquals(await res.json(), { url: "https://checkout.stripe.test/s" });
});

Deno.test("answers CORS preflight", async () => {
  const res = await handleRequest(new Request("http://localhost/billing", { method: "OPTIONS" }), { getUser, config, deps });
  assertEquals(res.status, 200);
});
