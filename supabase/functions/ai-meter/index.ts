// POST with the service role key. Sends pending billed AI spend to Stripe
// as meter events (see handler.ts). A scheduled workflow calls it.
// Needs STRIPE_SECRET_KEY.

import Stripe from "npm:stripe@18";
import { createClient } from "npm:@supabase/supabase-js@2";
import { type MeterDeps, type PendingCall, reportUsage } from "./handler.ts";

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

if (import.meta.main) {
  const stripe = new Stripe(env("STRIPE_SECRET_KEY"));
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const deps: MeterDeps = {
    pending: async (limit) => {
      const { data, error } = await db.rpc("ai_meter_pending", { p_limit: limit });
      if (error) throw error;
      return data as PendingCall[];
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
  };
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  Deno.serve((req) => handleRequest(req, { deps, serviceKey }));
}
