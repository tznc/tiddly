// Starts a Stripe Checkout for the Sync or Pro plan, monthly or yearly, or
// opens the Stripe customer portal to manage it. Prices are found by their
// lookup_key (sync_monthly, sync_yearly, pro_monthly, pro_yearly), plus the
// metered hosted AI price (lookup key ai_usage). The subscription carries
// `metadata.user_id`, which the stripe-webhook function uses to find the
// user when it writes their entitlement.

export type User = { id: string; email?: string };

export type BillingConfig = {
  returnUrl: string;
  /**
   * Internal test accounts (admin_config key test_coupon). When the caller's
   * email equals one of `emails` exactly, checkout applies `couponId` (a
   * 100%-off coupon) so plans can be tested without a real card.
   */
  testCoupon?: { emails: string[]; couponId: string };
};

const testCouponFor = (user: User, config: BillingConfig): string | undefined => {
  const t = config.testCoupon;
  if (!t?.couponId || !user.email) return undefined;
  return t.emails.includes(user.email) ? t.couponId : undefined;
};

export type BillingRequest = { action?: unknown; plan?: unknown; interval?: unknown };

const LOOKUP_KEYS: Record<string, Record<string, string>> = {
  sync: { month: "sync_monthly", year: "sync_yearly" },
  pro: { month: "pro_monthly", year: "pro_yearly" },
};

/** The metered hosted AI price: $0.000001 per unit of the tiddly_ai_usage meter. */
const AI_USAGE_KEY = "ai_usage";

export type BillingDeps = {
  findCustomer: (userId: string) => Promise<string | null>;
  priceForLookupKey: (key: string) => Promise<string | null>;
  createCustomer: (user: User) => Promise<string>;
  createCheckout: (args: {
    customer: string;
    userId: string;
    priceId: string;
    usagePriceId: string;
    returnUrl: string;
    couponId?: string;
  }) => Promise<string>;
  createPortal: (args: { customer: string; returnUrl: string }) => Promise<string>;
};

export type BillingResult =
  | { status: 200; url: string }
  | { status: 400 | 404; error: string };

export const handleBilling = async (
  { action, plan, interval }: BillingRequest,
  user: User,
  config: BillingConfig,
  deps: BillingDeps,
): Promise<BillingResult> => {
  if (action !== "checkout" && action !== "portal") return { status: 400, error: "unknown action" };
  let priceId = "";
  let usagePriceId = "";
  if (action === "checkout") {
    // Older desktop builds send no plan.
    if (plan === undefined && interval === undefined) [plan, interval] = ["sync", "month"];
    const key = LOOKUP_KEYS[String(plan)]?.[String(interval)];
    if (!Object.hasOwn(LOOKUP_KEYS, String(plan)) || !key) {
      return { status: 400, error: "choose sync or pro, monthly or yearly" };
    }
    const found = await deps.priceForLookupKey(key);
    if (!found) return { status: 404, error: `no price for ${key}` };
    priceId = found;
    const usage = await deps.priceForLookupKey(AI_USAGE_KEY);
    if (!usage) return { status: 404, error: `no price for ${AI_USAGE_KEY}` };
    usagePriceId = usage;
  }
  const existing = await deps.findCustomer(user.id);

  if (action === "portal") {
    if (!existing) return { status: 404, error: "no subscription to manage" };
    return { status: 200, url: await deps.createPortal({ customer: existing, returnUrl: config.returnUrl }) };
  }

  const customer = existing ?? (await deps.createCustomer(user));
  const url = await deps.createCheckout({
    customer,
    userId: user.id,
    priceId,
    usagePriceId,
    returnUrl: config.returnUrl,
    couponId: testCouponFor(user, config),
  });
  return { status: 200, url };
};
