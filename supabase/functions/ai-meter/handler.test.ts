import { assertEquals } from "jsr:@std/assert@1";
import { type MeterDeps, type PendingCall, reportUsage } from "./handler.ts";

const call = (id: number, microdollars = 1234): PendingCall => ({
  usage_id: id,
  stripe_customer_id: `cus_${id}`,
  billed_microdollars: microdollars,
  created_at: "2026-12-20T08:00:00Z",
});

const stripeError = (code: string) => Object.assign(new Error(code), { code });

const fakeDeps = (rows: PendingCall[], fail: (identifier: string) => Error | null = () => null) => {
  const sent: unknown[] = [];
  const marked: number[] = [];
  let asked = 0;
  const deps: MeterDeps = {
    pending: (limit) => {
      asked = limit;
      return Promise.resolve(rows);
    },
    sendEvent: (e) => {
      const err = fail(e.identifier);
      if (err) return Promise.reject(err);
      sent.push(e);
      return Promise.resolve();
    },
    markReported: (id) => {
      marked.push(id);
      return Promise.resolve();
    },
  };
  return { deps, sent, marked, asked: () => asked };
};

Deno.test("sends one tiddly_ai_usage event per call, valued in micro-dollars", async () => {
  const { deps, sent, marked } = fakeDeps([call(1, 10101), call(2)]);
  assertEquals(await reportUsage(deps), { reported: 2, failed: 0 });
  assertEquals(sent[0], {
    eventName: "tiddly_ai_usage",
    identifier: "ai_usage_1",
    customer: "cus_1",
    value: 10101,
    timestamp: Date.parse("2026-12-20T08:00:00Z") / 1000,
  });
  assertEquals(sent.length, 2);
  assertEquals(marked, [1, 2]);
});

Deno.test("a duplicate identifier counts as already sent", async () => {
  const { deps, marked } = fakeDeps([call(1)], () => stripeError("duplicate_meter_event"));
  assertEquals(await reportUsage(deps), { reported: 1, failed: 0 });
  assertEquals(marked, [1]);
});

Deno.test("a failed call stays unmarked; others still go", async () => {
  const { deps, marked } = fakeDeps([call(1), call(2)], (id) => (id === "ai_usage_1" ? stripeError("rate_limit") : null));
  assertEquals(await reportUsage(deps), { reported: 1, failed: 1 });
  assertEquals(marked, [2]);
});

Deno.test("passes the batch size through as a call limit", async () => {
  const { deps, asked } = fakeDeps([]);
  await reportUsage(deps, { batch: 7 });
  assertEquals(asked(), 7);
});
