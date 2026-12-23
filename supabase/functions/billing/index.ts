// POST { "action": "checkout", "plan": "sync" | "pro", "interval": "month" | "year" }
// or { "action": "portal" } with the user's Supabase JWT. Returns { url } to
// open in the browser. Needs STRIPE_SECRET_KEY and BILLING_RETURN_URL (the
// web account page). Test accounts get the admin_config test_coupon.

import Stripe from "npm:stripe@18";
import { createClient } from "npm:@supabase/supabase-js@2";
import { type BillingConfig, type BillingDeps, handleBilling, type User } from "./handler.ts";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
};

export const handleRequest = async (
  req: Request,
  {
    getUser,
    config,
    deps,
  }: { getUser: (authorization: string) => Promise<User | null>; config: BillingConfig; deps: BillingDeps },
): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const authorization = req.headers.get("authorization");
  const user = authorization ? await getUser(authorization) : null;
  if (!user) return Response.json({ error: "sign in first" }, { status: 401, headers: CORS });
  const body = await req.json().catch(() => ({}));
  const result = await handleBilling(body ?? {}, user, config, deps);
  return Response.json(result.status === 200 ? { url: result.url } : { error: result.error }, {
    status: result.status,
    headers: CORS,
  });
};

/**
 * The plan and metered AI on one subscription. Flexible billing mode lets a
 * yearly plan price and the monthly ai_usage price share it, so AI bills
 * monthly either way. The stripe-webhook function adds the $10 billing
 * threshold after creation, since Checkout cannot set it. A test account's
 * coupon (100% off) bills $0, but Checkout still collects a card.
 */
export const checkoutSessionParams = ({
  customer,
  userId,
  priceId,
  usagePriceId,
  returnUrl,
  couponId,
}: {
  customer: string;
  userId: string;
  priceId: string;
  usagePriceId: string;
  returnUrl: string;
  couponId?: string;
}): Stripe.Checkout.SessionCreateParams => ({
  mode: "subscription",
  customer,
  client_reference_id: userId,
  line_items: [{ price: priceId, quantity: 1 }, { price: usagePriceId }],
  subscription_data: { metadata: { user_id: userId }, billing_mode: { type: "flexible" } },
  payment_method_collection: "always",
  ...(couponId ? { discounts: [{ coupon: couponId }] } : {}),
  success_url: `${returnUrl}?checkout=success`,
  cancel_url: `${returnUrl}?checkout=cancel`,
});

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

if (import.meta.main) {
  const stripe = new Stripe(env("STRIPE_SECRET_KEY"));
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const returnUrl = env("BILLING_RETURN_URL");
  // admin_config key test_coupon ({emails, coupon_id}) gives those accounts a
  // coupon at checkout. Read per request, so a dashboard edit applies at once.
  const loadConfig = async (): Promise<BillingConfig> => {
    const { data, error } = await db.rpc("admin_config_get", { p_key: "test_coupon" });
    // A failed read only drops the test coupon; real checkouts go ahead.
    if (error) console.error("[billing] test_coupon read failed:", error.message);
    return { returnUrl, testCoupon: { emails: data?.emails ?? [], couponId: data?.coupon_id ?? "" } };
  };
  const deps: BillingDeps = {
    findCustomer: async (userId) => {
      const { data } = await db.from("entitlements").select("stripe_customer_id").eq("user_id", userId).maybeSingle();
      if (data?.stripe_customer_id) return data.stripe_customer_id;
      // Covers a customer created by an abandoned checkout.
      const found = await stripe.customers.search({ query: `metadata['user_id']:'${userId}'`, limit: 1 });
      return found.data[0]?.id ?? null;
    },
    priceForLookupKey: async (key) =>
      (await stripe.prices.list({ lookup_keys: [key], active: true, limit: 1 })).data[0]?.id ?? null,
    createCustomer: async (user) =>
      (await stripe.customers.create({ email: user.email, metadata: { user_id: user.id } })).id,
    createCheckout: async (args) => (await stripe.checkout.sessions.create(checkoutSessionParams(args))).url!,
    createPortal: async ({ customer, returnUrl }) =>
      (await stripe.billingPortal.sessions.create({ customer, return_url: returnUrl })).url,
  };
  const getUser = async (authorization: string) => {
    const client = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: authorization } },
    });
    const { data } = await client.auth.getUser();
    return data.user ? { id: data.user.id, email: data.user.email } : null;
  };
  Deno.serve(async (req) => handleRequest(req, { getUser, config: await loadConfig(), deps }));
}
