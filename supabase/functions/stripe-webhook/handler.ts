// Turns Stripe subscription events into rows of public.entitlements.
//
// Stripe can deliver events late or out of order, so the handler ignores the
// event payload and re-reads the subscription from Stripe before writing.
// The user is identified by `metadata.user_id`, set when checkout starts. The
// plan comes from `metadata.plan` (sync or pro) on the subscribed price.

export type Subscription = {
  id: string;
  customer: string | { id: string };
  status: string;
  metadata: Record<string, string>;
  billing_thresholds?: { amount_gte?: number | null } | null;
  // Moved onto subscription items in Stripe API 2025-03-31; read both.
  current_period_end?: number;
  items: { data: { current_period_end?: number; price?: { metadata?: Record<string, string> } }[] };
};

export type Entitlement = {
  user_id: string;
  stripe_customer_id: string;
  stripe_subscription_id: string;
  status: string;
  current_period_end: string;
  plan: "sync" | "pro";
};

/** Invoice usage early once it reaches $10, in cents. */
export const THRESHOLD_CENTS = 1000;

export type Deps = {
  setBillingThreshold: (subscriptionId: string, amountGte: number) => Promise<void>;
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
const PLANS = new Set(["sync", "pro"]);

const toEntitlement = (sub: Subscription): Entitlement | null => {
  const userId = sub.metadata.user_id;
  const item = sub.items.data.find((i) => PLANS.has(i.price?.metadata?.plan ?? ""));
  const periodEnd = item?.current_period_end ?? sub.current_period_end;
  if (!userId || !item || periodEnd === undefined) return null;
  return {
    user_id: userId,
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    stripe_subscription_id: sub.id,
    status: sub.status,
    current_period_end: new Date(periodEnd * 1000).toISOString(),
    plan: item.price!.metadata!.plan as Entitlement["plan"],
  };
};

export const handleEvent = async (
  event: Event,
  deps: Deps,
): Promise<"updated" | "ignored" | "skipped"> => {
  if (!SUBSCRIPTION_EVENTS.has(event.type)) return "ignored";
  const sub = await deps.retrieveSubscription(event.data.object.id);
  const row = toEntitlement(sub);
  if (!row) return "ignored";

  // Checkout cannot set billing thresholds, so add the $10 one here. The
  // update fires another event, which finds it set.
  if (ACTIVE.has(sub.status) && sub.billing_thresholds?.amount_gte !== THRESHOLD_CENTS) {
    await deps.setBillingThreshold(sub.id, THRESHOLD_CENTS);
  }

  // A user can hold an old, ended subscription and a newer one. Only an
  // active subscription may replace the one on record.
  const stored = await deps.currentEntitlement(row.user_id);
  if (stored && stored.stripe_subscription_id !== row.stripe_subscription_id && !ACTIVE.has(row.status)) {
    return "skipped";
  }
  await deps.upsertEntitlement(row);
  return "updated";
};
