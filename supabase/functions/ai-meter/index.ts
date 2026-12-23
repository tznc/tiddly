// POST with the service role key. Sends pending billed AI spend to Stripe
// as meter events (see handler.ts). A pg_cron job calls it every 15 minutes
// (see the ai_meter_cron migration). Needs STRIPE_SECRET_KEY.

import Stripe from "npm:stripe@18";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type CallDeps, type MeterDeps, type PendingCall, reportUsage } from "./handler.ts";

export const handleRequest = async (
  req: Request,
  { deps, serviceKey }: { deps: MeterDeps; serviceKey: string },
): Promise<Response> => {
  if (req.headers.get("authorization") !== `Bearer ${serviceKey}`) {
    return Response.json({ error: "service role only" }, { status: 401 });
  }
  return Response.json(await reportUsage(deps));
};

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

// Also used by ai-proxy to send each call as it settles.
export const meterDeps = (db: SupabaseClient, stripe: Stripe): MeterDeps & CallDeps => ({
  pending: async (limit) => {
    const { data, error } = await db.rpc("ai_meter_pending", { p_limit: limit });
    if (error) throw error;
    return data as PendingCall[];
  },
  call: async (usageId) => {
    const { data: usage, error } = await db
      .from("ai_usage")
      .select("user_id, billed_microdollars, created_at")
      .eq("id", usageId)
      .eq("status", "settled")
      .gt("billed_microdollars", 0)
      .is("meter_reported_at", null)
      .maybeSingle();
    if (error) throw error;
    if (!usage) return null;
    const { data: ent, error: entError } = await db
      .from("entitlements")
      .select("stripe_customer_id")
      .eq("user_id", usage.user_id)
      .maybeSingle();
    if (entError) throw entError;
    if (!ent?.stripe_customer_id) return null;
    return {
      usage_id: usageId,
      stripe_customer_id: ent.stripe_customer_id,
      billed_microdollars: usage.billed_microdollars,
      created_at: usage.created_at,
    };
  },
  sendEvent: async ({ eventName, identifier, customer, value, timestamp }) => {
    await stripe.billing.meterEvents.create({
      event_name: eventName,
      identifier,
      timestamp,
      payload: { stripe_customer_id: customer, value: String(value) },
    });
  },
  markReported: async (usageId) => {
    const { error } = await db.rpc("ai_meter_mark", { p_usage_id: usageId });
    if (error) throw error;
  },
});

if (import.meta.main) {
  const stripe = new Stripe(env("STRIPE_SECRET_KEY"));
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  Deno.serve((req) => handleRequest(req, { deps: meterDeps(db, stripe), serviceKey }));
}
