import { test } from "node:test";
import assert from "node:assert/strict";
import { hasStoredSession } from "./session.ts";

const storage = (items: Record<string, string>) => ({ getItem: (key: string) => items[key] ?? null });

test("hasStoredSession reads the key supabase-js uses for this project", () => {
  const url = "https://abc.supabase.co";
  assert.equal(hasStoredSession(storage({ "sb-abc-auth-token": "{}" }), url), true);
  assert.equal(hasStoredSession(storage({ "sb-other-auth-token": "{}" }), url), false);
  assert.equal(hasStoredSession(storage({ "sb-abc-auth-token-code-verifier": "x" }), url), false);
  assert.equal(hasStoredSession(storage({}), ""), false);
});
