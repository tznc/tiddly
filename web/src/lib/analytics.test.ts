import assert from "node:assert/strict";
import { test } from "node:test";
import { gtagOptions } from "./analytics.ts";

test("production builds send page views to the GA4 property", () => {
  assert.deepEqual(gtagOptions({}), { trackingID: "G-12KE3PRT7P", anonymizeIP: true });
});

test("PR preview builds send no analytics", () => {
  assert.equal(gtagOptions({ GITHUB_EVENT_NAME: "pull_request" }), undefined);
});
