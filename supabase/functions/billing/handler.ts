// Starts a Stripe Checkout for the sync subscription, or opens the Stripe
// customer portal to manage it. The subscription carries
// `metadata.user_id`, which the stripe-webhook function uses to find the
// user when it writes their entitlement.

export type User = { id: string; email?: string };

export type BillingConfig = { priceId: string; returnUrl: string };

export type BillingDeps = {
  findCustomer: (userId: string) => Promise<string | null>;
  createCustomer: (user: User) => Promise<string>;
  createCheckout: (args: {
    customer: string;
    userId: string;
    priceId: string;
    returnUrl: string;
  }) => Promise<string>;
  createPortal: (args: { customer: string; returnUrl: string }) => Promise<string>;
};

export type BillingResult =
  | { status: 200; url: string }
  | { status: 400 | 404; error: string };

export const handleBilling = async (
  action: string,
  user: User,
  config: BillingConfig,
  deps: BillingDeps,
): Promise<BillingResult> => {
  if (action !== "checkout" && action !== "portal") return { status: 400, error: "unknown action" };
  const existing = await deps.findCustomer(user.id);

  if (action === "portal") {
    if (!existing) return { status: 404, error: "no subscription to manage" };
    return { status: 200, url: await deps.createPortal({ customer: existing, returnUrl: config.returnUrl }) };
  }

  const customer = existing ?? (await deps.createCustomer(user));
  const url = await deps.createCheckout({
    customer,
    userId: user.id,
    priceId: config.priceId,
    returnUrl: config.returnUrl,
  });
  return { status: 200, url };
};
