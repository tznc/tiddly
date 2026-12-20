/**
 * Plans on the pricing page. The prices mirror the Stripe prices with lookup
 * keys sync_monthly, sync_yearly, pro_monthly and pro_yearly; Checkout shows
 * the charged amount and tax.
 */

import type { Interval } from "./account.ts";

export type PlanId = "free" | "sync" | "pro";

export interface PlanInfo {
  id: PlanId;
  name: string;
  summary: string;
  /** USD per month and per year. */
  price: { month: number; year: number };
  features: string[];
}

export const PLANS: PlanInfo[] = [
  {
    id: "free",
    name: "Free",
    summary: "The app, with light sync.",
    price: { month: 0, year: 0 },
    features: [
      "Desktop and phone apps",
      "Sync 2 wikis, 10 MB, hourly",
      "AI with your own API key",
    ],
  },
  {
    id: "sync",
    name: "Sync",
    summary: "Instant sync and hosted AI.",
    price: { month: 5, year: 48 },
    features: [
      "Everything in Free",
      "Instant sync for more wikis",
      "Publish wikis to the web",
      "Hosted AI: Haiku 5.5, Sonnet 5.5, Opus 5.5, GPT-6 Luna, GPT-6.1 Terra and GPT-6.2 Sol",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    summary: "Every hosted model.",
    price: { month: 12, year: 120 },
    features: ["Everything in Sync", "Hosted AI adds Fable 5.2 and GPT-6.3 Astra"],
  },
];

export const priceLabel = (plan: PlanId, interval: Interval): string => {
  const { price } = PLANS.find((p) => p.id === plan)!;
  return plan === "free" ? "$0" : `$${price[interval]} / ${interval}`;
};

export const intentSearch = (plan: "sync" | "pro", interval: Interval) => `?plan=${plan}&interval=${interval}`;

/** The plan a visitor chose before signing in, from the page's query. */
export const checkoutIntent = (search: string): { plan: "sync" | "pro"; interval: Interval } | null => {
  const params = new URLSearchParams(search);
  const plan = params.get("plan");
  const interval = params.get("interval");
  if ((plan !== "sync" && plan !== "pro") || (interval !== "month" && interval !== "year")) return null;
  return { plan, interval };
};
