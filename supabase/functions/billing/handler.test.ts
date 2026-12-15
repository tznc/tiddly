import { assertEquals } from "jsr:@std/assert@1";
import { type BillingDeps, handleBilling } from "./handler.ts";

const USER = { id: "00000000-0000-0000-0000-0000000000a1", email: "a@test.local" };
const CONFIG = { priceId: "price_sync", returnUrl: "https://tiddly.app/billing/done" };

const fakeDeps = (existingCustomer: string | null) => {
  const calls: string[] = [];
  const deps: BillingDeps = {
    findCustomer: (userId) => {
      calls.push(`find:${userId}`);
      return Promise.resolve(existingCustomer);
    },
    createCustomer: (user) => {
      calls.push(`create:${user.id}`);
      return Promise.resolve("cus_new");
    },
    createCheckout: (args) => {
      calls.push(`checkout:${args.customer}:${args.priceId}:${args.userId}`);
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
  assertEquals(await handleBilling("checkout", USER, CONFIG, deps), { status: 200, url: "https://checkout.stripe.test/s" });
  assertEquals(calls, [`find:${USER.id}`, `create:${USER.id}`, `checkout:cus_new:price_sync:${USER.id}`]);
});

Deno.test("checkout reuses an existing customer", async () => {
  const { deps, calls } = fakeDeps("cus_old");
  await handleBilling("checkout", USER, CONFIG, deps);
  assertEquals(calls, [`find:${USER.id}`, `checkout:cus_old:price_sync:${USER.id}`]);
});

Deno.test("portal opens for an existing customer", async () => {
  const { deps } = fakeDeps("cus_old");
  assertEquals(await handleBilling("portal", USER, CONFIG, deps), { status: 200, url: "https://billing.stripe.test/p" });
});

Deno.test("portal without a customer is not found", async () => {
  const { deps, calls } = fakeDeps(null);
  assertEquals(await handleBilling("portal", USER, CONFIG, deps), { status: 404, error: "no subscription to manage" });
  assertEquals(calls, [`find:${USER.id}`]);
});

Deno.test("unknown actions are rejected", async () => {
  const { deps } = fakeDeps(null);
  assertEquals(await handleBilling("refund", USER, CONFIG, deps), { status: 400, error: "unknown action" });
});
