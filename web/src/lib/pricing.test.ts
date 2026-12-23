import assert from "node:assert/strict";
import { test } from "node:test";
import { PLANS, checkoutIntent, intentSearch, priceLabel } from "./pricing.ts";

test("lists Free, Sync and Pro in order", () => {
  assert.deepEqual(
    PLANS.map((p) => p.id),
    ["free", "sync", "pro"],
  );
});

test("price labels follow the interval", () => {
  assert.equal(priceLabel("free", "month"), "$0");
  assert.equal(priceLabel("sync", "month"), "$5 / month");
  assert.equal(priceLabel("sync", "year"), "$48 / year");
  assert.equal(priceLabel("pro", "month"), "$12 / month");
  assert.equal(priceLabel("pro", "year"), "$120 / year");
});

test("Pro adds the Pro-only models", () => {
  const pro = PLANS.find((p) => p.id === "pro")!;
  assert.ok(pro.features.some((f) => f.includes("Fable 5.2") && f.includes("GPT-6.3 Astra")));
});

test("a checkout intent survives the sign-in round trip in the query", () => {
  assert.equal(intentSearch("pro", "year"), "?plan=pro&interval=year");
  assert.deepEqual(checkoutIntent("?plan=pro&interval=year"), { plan: "pro", interval: "year" });
  assert.deepEqual(checkoutIntent("?plan=sync&interval=month&code=abc"), { plan: "sync", interval: "month" });
});

test("anything else is no intent", () => {
  assert.equal(checkoutIntent(""), null);
  assert.equal(checkoutIntent("?plan=free&interval=month"), null);
  assert.equal(checkoutIntent("?plan=pro&interval=week"), null);
});
