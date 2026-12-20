// Stripe webhook: verifies the signature, then hands the event to handler.ts.
// Needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET; SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided by the Edge Functions runtime.
// After each entitlement change it asks the publish function to re-sync the
// user's pub.tiddly.app routes, so a lapsed subscription takes their wikis
// offline and a renewal brings them back.

import Stripe from "npm:stripe@18";
import { createClient } from "npm:@supabase/supabase-js@2";
import { type Deps, type Entitlement, handleEvent, type Subscription } from "./handler.ts";

const cryptoProvider = Stripe.createSubtleCryptoProvider();

export const handleRequest = async (
  req: Request,
  { stripe, secret, deps }: { stripe: Stripe; secret: string; deps: Deps },
): Promise<Response> => {
  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("missing stripe-signature", { status: 400 });
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(await req.text(), signature, secret, undefined, cryptoProvider);
  } catch {
    return new Response("invalid signature", { status: 400 });
  }
  const result = await handleEvent(event as { type: string; data: { object: { id: string } } }, deps);
  return Response.json({ result });
};

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

if (import.meta.main) {
  const stripe = new Stripe(env("STRIPE_SECRET_KEY"));
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const deps: Deps = {
    setBillingThreshold: async (id, amountGte) => {
      await stripe.subscriptions.update(id, { billing_thresholds: { amount_gte: amountGte } });
    },
    retrieveSubscription: async (id) => (await stripe.subscriptions.retrieve(id)) as unknown as Subscription,
    currentEntitlement: async (userId) => {
      const { data, error } = await db.from("entitlements").select().eq("user_id", userId).maybeSingle();
      if (error) throw error;
      return data as Entitlement | null;
    },
    upsertEntitlement: async (row) => {
      const { error } = await db.from("entitlements").upsert({ ...row, updated_at: new Date().toISOString() });
      if (error) throw error;
      // Best effort: the scheduled reconcile catches anything missed here.
      await fetch(`${env("SUPABASE_URL")}/functions/v1/publish`, {
        method: "POST",
        headers: { authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "content-type": "application/json" },
        body: JSON.stringify({ action: "reconcile", user: row.user_id }),
      }).catch((e) => console.error("publish reconcile failed", e));
    },
  };
  const secret = env("STRIPE_WEBHOOK_SECRET");
  Deno.serve((req) => handleRequest(req, { stripe, secret, deps }));
}
