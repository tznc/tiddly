import { afterEach, describe, expect, it } from "vitest";

import {
  openDesktopPath,
  syncEnable,
  syncErrorCode,
  syncNow,
  syncSetAuth,
  syncSetupKeys,
  syncStatus,
  twPutTiddler,
} from "../../src/lib/api";
import { TestWiki } from "../test-utils";
import { ANON_KEY, SUPABASE_URL, signUp } from "./stack";

const errorCodeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error: unknown) => syncErrorCode(error),
  );

describe("sync commands against Supabase", () => {
  let wiki: TestWiki | undefined;

  afterEach(async () => {
    await syncSetAuth(null);
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("enables sync for the open wiki and pushes later saves", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await syncSetAuth({ projectUrl: SUPABASE_URL, apiKey: ANON_KEY, accessToken: await signUp(true, "sync") });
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

  it("refuses a free account with payment_required", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await syncSetAuth({ projectUrl: SUPABASE_URL, apiKey: ANON_KEY, accessToken: await signUp(false, "sync") });
    await syncSetupKeys();
    expect(await errorCodeOf(syncEnable())).toBe("payment_required");
  });
});
