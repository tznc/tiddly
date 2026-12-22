import { assertEquals } from "jsr:@std/assert@1";
import { type Deps, type Entitlement, handleEvent, type Subscription } from "./handler.ts";

const USER = "00000000-0000-0000-0000-0000000000a1";

const sub = (overrides: Partial<Subscription> = {}): Subscription => ({
  id: "sub_1",
  customer: "cus_1",
  status: "active",
  metadata: { user_id: USER },
  items: { data: [{ current_period_end: 1_900_000_000, price: { metadata: { plan: "sync" } } }] },
  ...overrides,
});

const fakeDeps = (latest: Subscription, stored: Entitlement | null = null) => {
  const written: Entitlement[] = [];
  const thresholds: string[] = [];
  const deps: Deps = {
    setBillingThreshold: (id, amountGte) => {
      thresholds.push(`${id}:${amountGte}`);
      return Promise.resolve();
    },
    retrieveSubscription: (id) => Promise.resolve({ ...latest, id }),
    currentEntitlement: () => Promise.resolve(stored),
    upsertEntitlement: (row) => {
      written.push(row);
      return Promise.resolve();
    },
  };
  return { deps, written, thresholds };
};

const event = (type: string, id = "sub_1") => ({ type, data: { object: { id } } });

Deno.test("writes the latest subscription state, not the event payload", async () => {
  const { deps, written } = fakeDeps(sub({ status: "past_due" }));
  assertEquals(await handleEvent(event("customer.subscription.updated"), deps), "updated");
  assertEquals(written, [
    {
      user_id: USER,
      stripe_customer_id: "cus_1",
      stripe_subscription_id: "sub_1",
      status: "past_due",
      current_period_end: new Date(1_900_000_000 * 1000).toISOString(),
      plan: "sync",
    },
  ]);
});

Deno.test("reads the period end from the subscription on older API versions", async () => {
  const { deps, written } = fakeDeps(
    sub({ current_period_end: 1_800_000_000, items: { data: [{ price: { metadata: { plan: "pro" } } }] } }),
  );
  await handleEvent(event("customer.subscription.created"), deps);
  assertEquals(written[0].current_period_end, new Date(1_800_000_000 * 1000).toISOString());
});

Deno.test("accepts an expanded customer object", async () => {
  const { deps, written } = fakeDeps(sub({ customer: { id: "cus_2" } }));
  await handleEvent(event("customer.subscription.created"), deps);
  assertEquals(written[0].stripe_customer_id, "cus_2");
});

Deno.test("ignores unrelated events and subscriptions without a user", async () => {
  const unrelated = fakeDeps(sub());
  assertEquals(await handleEvent(event("invoice.paid"), unrelated.deps), "ignored");
  const anonymous = fakeDeps(sub({ metadata: {} }));
  assertEquals(await handleEvent(event("customer.subscription.created"), anonymous.deps), "ignored");
  assertEquals([...unrelated.written, ...anonymous.written], []);
});

Deno.test("an old subscription ending does not revoke a newer active one", async () => {
  const stored: Entitlement = {
    user_id: USER,
    stripe_customer_id: "cus_1",
    stripe_subscription_id: "sub_new",
    status: "active",
    current_period_end: new Date(1_900_000_000 * 1000).toISOString(),
    plan: "sync",
  };
  const { deps, written } = fakeDeps(sub({ status: "canceled" }), stored);
  assertEquals(await handleEvent(event("customer.subscription.deleted", "sub_old"), deps), "skipped");
  assertEquals(written, []);
});

Deno.test("a new active subscription replaces an older one", async () => {
  const stored: Entitlement = {
    user_id: USER,
    stripe_customer_id: "cus_1",
    stripe_subscription_id: "sub_old",
    status: "canceled",
    current_period_end: new Date(0).toISOString(),
    plan: "sync",
  };
  const { deps, written } = fakeDeps(sub(), stored);
  assertEquals(await handleEvent(event("customer.subscription.created", "sub_new"), deps), "updated");
  assertEquals(written[0].stripe_subscription_id, "sub_new");
});

Deno.test("takes the plan from the price metadata of the plan item", async () => {
  const { deps, written } = fakeDeps(
    sub({
      items: {
        data: [
          { price: { metadata: {} } },
          { current_period_end: 1_900_000_000, price: { metadata: { plan: "pro" } } },
        ],
      },
    }),
  );
  await handleEvent(event("customer.subscription.updated"), deps);
  assertEquals(written[0].plan, "pro");
});

Deno.test("ignores subscriptions without a Sync or Pro price", async () => {
  const { deps, written } = fakeDeps(
    sub({ items: { data: [{ current_period_end: 1_900_000_000, price: { metadata: { plan: "team" } } }] } }),
  );
  assertEquals(await handleEvent(event("customer.subscription.updated"), deps), "ignored");
  assertEquals(written, []);
});

Deno.test("an active subscription without a threshold gets the $10 billing threshold", async () => {
  const fresh = fakeDeps(sub());
  await handleEvent(event("customer.subscription.created"), fresh.deps);
  assertEquals(fresh.thresholds, ["sub_1:1000"]);

  const set = fakeDeps(sub({ billing_thresholds: { amount_gte: 1000 } }));
  await handleEvent(event("customer.subscription.updated"), set.deps);
  assertEquals(set.thresholds, []);

  const canceled = fakeDeps(sub({ status: "canceled" }));
  await handleEvent(event("customer.subscription.deleted"), canceled.deps);
  assertEquals(canceled.thresholds, []);
});
