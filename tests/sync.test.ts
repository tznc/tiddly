import { afterEach, describe, expect, it } from "vitest";

import { openDesktopPath, syncNow, syncSetAuth, syncErrorCode, syncStatus } from "../src/lib/api";
import { TestWiki } from "./test-utils";

const errorCodeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error: unknown) => syncErrorCode(error),
  );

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
      unreadableFile: null,
    });
    expect(await errorCodeOf(syncNow())).toBe("not_linked");
  });
});
