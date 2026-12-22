import { assertEquals } from "jsr:@std/assert@1";
import Stripe from "npm:stripe@18";
import { handleRequest } from "./index.ts";
import type { Deps } from "./handler.ts";

const SECRET = "whsec_test";
const stripe = new Stripe("sk_test_unused");
const crypto = Stripe.createSubtleCryptoProvider();

const deps: Deps = {
  setBillingThreshold: () => Promise.resolve(),
  retrieveSubscription: () => Promise.reject(new Error("not called for ignored events")),
  currentEntitlement: () => Promise.resolve(null),
  upsertEntitlement: () => Promise.resolve(),
};

const body = JSON.stringify({ id: "evt_1", object: "event", type: "invoice.paid", data: { object: { id: "in_1" } } });

const post = (signature: string) =>
  new Request("http://localhost/stripe-webhook", { method: "POST", body, headers: { "stripe-signature": signature } });

Deno.test("accepts a correctly signed event", async () => {
  const signature = await stripe.webhooks.generateTestHeaderStringAsync({
    payload: body,
    secret: SECRET,
    cryptoProvider: crypto,
  });
  const res = await handleRequest(post(signature), { stripe, secret: SECRET, deps });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { result: "ignored" });
});

Deno.test("rejects a bad or missing signature", async () => {
  const signature = await stripe.webhooks.generateTestHeaderStringAsync({
    payload: body,
    secret: "whsec_other",
    cryptoProvider: crypto,
  });
  assertEquals((await handleRequest(post(signature), { stripe, secret: SECRET, deps })).status, 400);
  const unsigned = new Request("http://localhost/stripe-webhook", { method: "POST", body });
  assertEquals((await handleRequest(unsigned, { stripe, secret: SECRET, deps })).status, 400);
});
