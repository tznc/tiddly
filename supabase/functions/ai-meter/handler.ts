// Reports billed AI spend to the Stripe Billing Meter tiddly_ai_usage: one
// event per settled call, valued in micro-dollars and identified by
// `ai_usage_<id>`, so a retry after a lost response is dropped by Stripe
// instead of billed twice. A call is marked reported once its event is
// accepted; otherwise the next run sends it again.

export const METER_EVENT = "tiddly_ai_usage";

export type PendingCall = {
  usage_id: number;
  stripe_customer_id: string;
  billed_microdollars: number;
  created_at: string;
};

export type MeterEvent = {
  eventName: string;
  identifier: string;
  customer: string;
  /** Micro-dollars. */
  value: number;
  /** Unix seconds. */
  timestamp: number;
};

export type MeterDeps = {
  /** Up to `limit` calls. */
  pending: (limit: number) => Promise<PendingCall[]>;
  sendEvent: (event: MeterEvent) => Promise<void>;
  markReported: (usageId: number) => Promise<void>;
};

const isDuplicate = (e: unknown) => (e as { code?: string })?.code === "duplicate_meter_event";

export const reportUsage = async (deps: MeterDeps, { batch = 500 }: { batch?: number } = {}) => {
  let reported = 0;
  let failed = 0;
  for (const row of await deps.pending(batch)) {
    const identifier = `ai_usage_${row.usage_id}`;
    try {
      await deps.sendEvent({
        eventName: METER_EVENT,
        identifier,
        customer: row.stripe_customer_id,
        value: row.billed_microdollars,
        timestamp: Math.floor(Date.parse(row.created_at) / 1000),
      });
    } catch (e) {
      if (!isDuplicate(e)) {
        console.error(`meter event ${identifier} failed`, e);
        failed++;
        continue;
      }
    }
    await deps.markReported(row.usage_id);
    reported++;
  }
  return { reported, failed };
};
