// Turns Stripe subscription events into rows of public.entitlements.
//
// Stripe can deliver events late or out of order, so the handler ignores the
// event payload and re-reads the subscription from Stripe before writing.
// The user is identified by `metadata.user_id`, set when checkout starts.

export type Subscription = {
  id: string;
  customer: string | { id: string };
  status: string;
  metadata: Record<string, string>;
  // Moved onto subscription items in Stripe API 2025-03-31; read both.
  current_period_end?: number;
  items: { data: { current_period_end?: number }[] };
};

export type Entitlement = {
  user_id: string;
  stripe_customer_id: string;
  stripe_subscription_id: string;
  status: string;
  current_period_end: string;
};

export type Deps = {
  retrieveSubscription: (id: string) => Promise<Subscription>;
  currentEntitlement: (userId: string) => Promise<Entitlement | null>;
  upsertEntitlement: (row: Entitlement) => Promise<void>;
};

type Event = { type: string; data: { object: { id: string } } };

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
]);

const ACTIVE = new Set(["active", "trialing"]);

const toEntitlement = (sub: Subscription): Entitlement | null => {
  const userId = sub.metadata.user_id;
  const periodEnd = sub.items.data[0]?.current_period_end ?? sub.current_period_end;
  if (!userId || periodEnd === undefined) return null;
  return {
    user_id: userId,
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    stripe_subscription_id: sub.id,
    status: sub.status,
    current_period_end: new Date(periodEnd * 1000).toISOString(),
  };
};

export const handleEvent = async (
  event: Event,
  deps: Deps,
): Promise<"updated" | "ignored" | "skipped"> => {
  if (!SUBSCRIPTION_EVENTS.has(event.type)) return "ignored";
  const row = toEntitlement(await deps.retrieveSubscription(event.data.object.id));
  if (!row) return "ignored";

  // A user can hold an old, ended subscription and a newer one. Only an
  // active subscription may replace the one on record.
  const stored = await deps.currentEntitlement(row.user_id);
  if (stored && stored.stripe_subscription_id !== row.stripe_subscription_id && !ACTIVE.has(row.status)) {
    return "skipped";
  }
  await deps.upsertEntitlement(row);
  return "updated";
};
