// POST { model, messages, system?, max_tokens? } with the user's Supabase JWT.
// Streams `text/event-stream`. Needs ANTHROPIC_API_KEY, OPENAI_API_KEY and
// OPENROUTER_API_KEY (an unset key only breaks that provider's models), and
// STRIPE_SECRET_KEY to send each settled call to Stripe (without it, the
// ai-meter sweep sends them).

import Stripe from "npm:stripe@18";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { meterCall } from "../ai-meter/handler.ts";
import { meterDeps } from "../ai-meter/index.ts";
import { CORS, handleProxy, type ProxyDeps, QuotaError, type Reservation } from "./handler.ts";
import type { ProviderKeys } from "./providers.ts";

export const handleRequest = async (
  req: Request,
  {
    getUserId,
    deps,
    keys,
  }: { getUserId: (authorization: string) => Promise<string | null>; deps: ProxyDeps; keys: ProviderKeys },
): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const authorization = req.headers.get("authorization");
  const userId = authorization ? await getUserId(authorization) : null;
  if (!userId) return Response.json({ error: "sign in first" }, { status: 401, headers: CORS });
  const body = await req.json().catch(() => null);
  return handleProxy(body, userId, deps, keys);
};

// Reserve and settle are service-role-only RPCs (see the ai_quota migration).
export const dbDeps = (db: SupabaseClient, fetchFn: typeof fetch = fetch): ProxyDeps => ({
  model: async (id) => {
    const { data } = await db
      .from("ai_models")
      .select("provider, upstream_model, max_input_tokens")
      .eq("id", id)
      .eq("enabled", true)
      .maybeSingle();
    return data;
  },
  reserve: async (userId, modelId, estimate) => {
    const { data, error } = await db
      .rpc("ai_reserve", { p_user: userId, p_model: modelId, p_estimate: estimate })
      .single<{ usage_id: number; plan: Reservation["plan"]; remaining: number | null }>();
    if (error?.code === "PT402") throw new QuotaError(402, error.message);
    if (error?.code === "PT404") throw new QuotaError(404, error.message);
    if (error?.code === "PT429") throw new QuotaError(429, error.message);
    if (error || !data) throw new Error(error?.message ?? "ai_reserve returned nothing");
    return { usageId: data.usage_id, plan: data.plan, remaining: data.remaining };
  },
  settle: async (usageId, input, output, cacheWrite, cacheRead) => {
    const { data, error } = await db
      .rpc("ai_settle", {
        p_usage_id: usageId,
        p_input: input,
        p_output: output,
        p_cache_write: cacheWrite,
        p_cache_read: cacheRead,
      })
      .single<{ remaining: number | null }>();
    if (error) throw new Error(error.message);
    return data?.remaining ?? null;
  },
  fetch: (req) => fetchFn(req),
});

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

if (import.meta.main) {
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const keys: ProviderKeys = {
    anthropic: Deno.env.get("ANTHROPIC_API_KEY") ?? "",
    openai: Deno.env.get("OPENAI_API_KEY") ?? "",
    openrouter: Deno.env.get("OPENROUTER_API_KEY") ?? "",
  };
  const getUserId = async (authorization: string) => {
    const { data } = await db.auth.getUser(authorization.replace(/^Bearer\s+/i, ""));
    return data.user?.id ?? null;
  };
  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const metering = stripeKey ? meterDeps(db, new Stripe(stripeKey)) : null;
  // Keeps the worker alive until Stripe answers, without holding the response.
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime;
  const meter = metering && runtime ? (usageId: number) => runtime.waitUntil(meterCall(metering, usageId)) : undefined;
  const waitUntil = runtime && ((p: Promise<unknown>) => runtime.waitUntil(p));
  Deno.serve((req) => handleRequest(req, { getUserId, deps: { ...dbDeps(db), meter, waitUntil }, keys }));
}
