// @vitest-environment node
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { watchWiki } from "../../src/sync/realtime";
import { ANON_KEY, SUPABASE_URL, insertAsService, signUp, signUpUser } from "./stack";

const createWiki = async (ownerId: string) => {
  const id = crypto.randomUUID();
  await insertAsService("wikis", { id, created_by: ownerId });
  await insertAsService("wiki_members", { wiki_id: id, user_id: ownerId, role: "owner" });
  return id;
};

const clientFor = async (token: string) => {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
  await client.realtime.setAuth(token);
  return client;
};

const push = (authorId: string, wikiId: string, syncId: number) =>
  insertAsService("changes", {
    wiki_id: wikiId,
    sync_id: syncId,
    tiddler_key: `\\x${"11".repeat(32)}`,
    device_id: crypto.randomUUID(),
    author_id: authorId,
    key_version: 1,
    payload: "\\xaa",
  });

describe("watchWiki against Supabase realtime", () => {
  it("hears pushes from other devices; outsiders do not", async () => {
    const owner = await signUpUser(true, "rt");
    const outsider = await signUp(true, "rt");
    const wikiId = await createWiki(owner.userId);

    const heard = vi.fn();
    const ownerClient = await clientFor(owner.token);
    const outsiderClient = await clientFor(outsider);
    const { stop: stopOwner } = watchWiki(ownerClient, wikiId, heard);
    const outsiderHeard = vi.fn();
    const { stop: stopOutsider } = watchWiki(outsiderClient, wikiId, outsiderHeard);
    await vi.waitFor(() => expect(ownerClient.getChannels()[0]?.state).toBe("joined"), { timeout: 10_000 });

    let syncId = 0;
    await vi.waitFor(
      async () => {
        await push(owner.userId, wikiId, ++syncId);
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(heard).toHaveBeenCalled();
      },
      { timeout: 15_000, interval: 0 },
    );
    expect(outsiderHeard).not.toHaveBeenCalled();

    stopOwner();
    stopOutsider();
    await Promise.all([ownerClient.removeAllChannels(), outsiderClient.removeAllChannels()]);
  }, 30_000);
});
