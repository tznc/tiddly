/**
 * Account and billing calls for the account and pricing pages. Checkout
 * and the customer portal are Stripe-hosted pages; the billing Edge Function
 * returns their URLs. The AI spend limit and usage come from Postgres RPCs.
 */

export type Plan = "free" | "sync" | "pro";
export type Interval = "month" | "year";

type Result = { data: unknown; error: unknown };

/** The part of the Supabase client these calls use. */
export interface AccountClient {
  functions: { invoke: (name: string, options: { body: Record<string, unknown> }) => Promise<Result> };
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<Result>;
}

export interface AiSummary {
  plan: Plan;
  billedUsd: number;
  /** Null on the free plan. */
  spendLimitUsd: number | null;
  includedUsd: number;
  /** The next billing date. Null on the free plan. */
  resetsAt: Date | null;
}

/** Edge Functions answer errors as `{ error }`; supabase-js puts the Response in `context`. */
const functionError = async (error: unknown, fallback: string): Promise<Error> => {
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    const body = (await context
      .clone()
      .json()
      .catch(() => null)) as { error?: unknown } | null;
    if (typeof body?.error === "string") return new Error(body.error);
  }
  return new Error(fallback);
};

const billingUrl = async (client: AccountClient, body: Record<string, unknown>, fallback: string): Promise<string> => {
  const { data, error } = await client.functions.invoke("billing", { body });
  if (error) throw await functionError(error, fallback);
  const url = (data as { url?: unknown } | null)?.url;
  if (typeof url !== "string") throw new Error(fallback);
  return url;
};

export const startCheckout = (client: AccountClient, plan: "sync" | "pro", interval: Interval) =>
  billingUrl(client, { action: "checkout", plan, interval }, "Could not start checkout");

export const openBillingPortal = (client: AccountClient) =>
  billingUrl(client, { action: "portal" }, "Could not open billing");

const toNumber = (value: unknown) => (value === null || value === undefined ? null : Number(value));

export const loadAiSummary = async (client: AccountClient): Promise<AiSummary> => {
  const { data, error } = await client.rpc("ai_usage_summary");
  if (error) throw new Error((error as { message?: string }).message ?? "Could not load AI usage");
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
  return {
    plan: row.plan as Plan,
    billedUsd: toNumber(row.billed_usd) ?? 0,
    spendLimitUsd: toNumber(row.spend_limit_usd),
    includedUsd: toNumber(row.included_usd) ?? 0,
    resetsAt: row.resets_at ? new Date(String(row.resets_at)) : null,
  };
};

/** Empty means the default limit. Throws on anything but a number of zero or more. */
export const parseSpendLimit = (input: string): number | null => {
  const text = input.trim().replace(/^\$/, "");
  if (text === "") return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) throw new Error("Enter an amount of zero or more.");
  return value;
};

export const saveSpendLimit = async (client: AccountClient, input: string): Promise<void> => {
  const { error } = await client.rpc("ai_set_spend_limit", { p_limit_usd: parseSpendLimit(input) });
  if (error) throw new Error((error as { message?: string }).message ?? "Could not save the spend limit");
};

/** Stripe Checkout returns to the account page with ?checkout=success or ?checkout=cancel. */
export const checkoutReturn = (search: string): "success" | "cancel" | null => {
  const value = new URLSearchParams(search).get("checkout");
  return value === "success" || value === "cancel" ? value : null;
};
