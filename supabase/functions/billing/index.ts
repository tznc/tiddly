// POST { "action": "checkout" | "portal" } with the user's Supabase JWT.
// Returns { url } to open in the browser. Needs STRIPE_SECRET_KEY,
// STRIPE_SYNC_PRICE_ID and BILLING_RETURN_URL.

import Stripe from "npm:stripe@18";
import { createClient } from "npm:@supabase/supabase-js@2";
import { type BillingConfig, type BillingDeps, handleBilling, type User } from "./handler.ts";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
};

export const handleRequest = async (
  req: Request,
  { getUser, config, deps }: { getUser: (authorization: string) => Promise<User | null>; config: BillingConfig; deps: BillingDeps },
): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const authorization = req.headers.get("authorization");
  const user = authorization ? await getUser(authorization) : null;
  if (!user) return Response.json({ error: "sign in first" }, { status: 401, headers: CORS });
  const { action } = await req.json().catch(() => ({ action: "" }));
  const result = await handleBilling(String(action), user, config, deps);
  const body = result.status === 200 ? { url: result.url } : { error: result.error };
  return Response.json(body, { status: result.status, headers: CORS });
};

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

if (import.meta.main) {
  const stripe = new Stripe(env("STRIPE_SECRET_KEY"));
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const config: BillingConfig = { priceId: env("STRIPE_SYNC_PRICE_ID"), returnUrl: env("BILLING_RETURN_URL") };
  const deps: BillingDeps = {
    findCustomer: async (userId) => {
      const { data } = await db.from("entitlements").select("stripe_customer_id").eq("user_id", userId).maybeSingle();
      if (data?.stripe_customer_id) return data.stripe_customer_id;
      // Covers a customer created by an abandoned checkout.
      const found = await stripe.customers.search({ query: `metadata['user_id']:'${userId}'`, limit: 1 });
      return found.data[0]?.id ?? null;
    },
    createCustomer: async (user) =>
      (await stripe.customers.create({ email: user.email, metadata: { user_id: user.id } })).id,
    createCheckout: async ({ customer, userId, priceId, returnUrl }) => {
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer,
        client_reference_id: userId,
        line_items: [{ price: priceId, quantity: 1 }],
        subscription_data: { metadata: { user_id: userId } },
        success_url: `${returnUrl}?checkout=success`,
        cancel_url: `${returnUrl}?checkout=cancel`,
      });
      return session.url!;
    },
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
  Deno.serve((req) => handleRequest(req, { getUser, config, deps }));
}
