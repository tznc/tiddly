import { afterEach, describe, expect, it } from "vitest";

import {
  openDesktopPath,
  syncEnable,
  syncNow,
  syncSetAuth,
  syncSetupKeys,
  syncErrorCode,
  syncStatus,
  twPutTiddler,
} from "../src/lib/api";
import { TestWiki } from "./test-utils";

// Network cases need the local Supabase stack (`npx supabase start`) and
// TIDDLY_SUPABASE_URL=http://127.0.0.1:54321. Keys default to the CLI's
// well-known local demo keys.
const SUPABASE_URL = process.env.TIDDLY_SUPABASE_URL;
const ANON_KEY =
  process.env.TIDDLY_SUPABASE_ANON_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE_KEY =
  process.env.TIDDLY_SUPABASE_SERVICE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const errorCodeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error: unknown) => syncErrorCode(error),
  );

const signUp = async (paid: boolean): Promise<string> => {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: ANON_KEY, "content-type": "application/json" },
    body: JSON.stringify({ email: `sync-${crypto.randomUUID()}@test.local`, password: "password123" }),
  });
  const session = await res.json();
  if (paid) {
    await fetch(`${SUPABASE_URL}/rest/v1/entitlements`, {
      method: "POST",
      headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ user_id: session.user.id, status: "active", current_period_end: "2099-01-01T00:00:00Z" }),
    });
  }
  return session.access_token;
};

describe("sync commands", () => {
  let wiki: TestWiki | undefined;

  afterEach(async () => {
    await syncSetAuth(null);
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("reports a signed-out, unlinked wiki", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    expect(await syncStatus()).toEqual({
      signedIn: false,
      keysReady: false,
      linkedWikiId: null,
      pending: 0,
      nextRoundAt: null,
      queuePosition: null,
    });
    expect(await errorCodeOf(syncNow())).toBe("not_linked");
  });

  it.skipIf(!SUPABASE_URL)("enables sync for the open wiki and pushes later saves", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await syncSetAuth({ projectUrl: SUPABASE_URL!, apiKey: ANON_KEY, accessToken: await signUp(true) });
    expect(await errorCodeOf(syncEnable())).toBe("keys_missing");

    await syncSetupKeys();
    const wikiId = await syncEnable();
    const status = await syncStatus();
    expect(status).toMatchObject({ signedIn: true, keysReady: true, linkedWikiId: wikiId });
    expect(status.pending).toBeGreaterThan(0);

    const first = await syncNow();
    expect(first.pushed).toBe(status.pending);

    await twPutTiddler("Synced Note", { text: "hello" });
    expect((await syncStatus()).pending).toBe(1);
    expect(await syncNow()).toMatchObject({ pushed: 1 });
    expect((await syncStatus()).pending).toBe(0);
  });

  it.skipIf(!SUPABASE_URL)("refuses a free account with payment_required", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await syncSetAuth({ projectUrl: SUPABASE_URL!, apiKey: ANON_KEY, accessToken: await signUp(false) });
    await syncSetupKeys();
    expect(await errorCodeOf(syncEnable())).toBe("payment_required");
  });
});
