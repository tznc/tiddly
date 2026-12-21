// @vitest-environment node
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { watchWiki } from "../../src/sync/realtime";
import { ANON_KEY, SUPABASE_URL, signUp } from "./stack";

const rest = async (token: string, path: string, body: unknown) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: "POST",
    headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

const clientFor = async (token: string) => {
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
  await client.realtime.setAuth(token);
  return client;
};

const push = (token: string, wikiId: string) =>
  rest(token, "rpc/push_changes", {
    p_wiki_id: wikiId,
    p_device_id: crypto.randomUUID(),
    p_key_version: 1,
    p_tiddler_keys: [`\\x${"11".repeat(32)}`],
    p_payloads: ["\\xaa"],
  });

describe("watchWiki against Supabase realtime", () => {
  it("hears pushes from other devices; outsiders do not", async () => {
    const owner = await signUp(true, "rt");
    const outsider = await signUp(true, "rt");
    const wikiId: string = await rest(owner, "rpc/create_wiki", { p_wrapped_key: "\\x01" });

    const heard = vi.fn();
    const ownerClient = await clientFor(owner);
    const outsiderClient = await clientFor(outsider);
    const { stop: stopOwner } = watchWiki(ownerClient, wikiId, heard);
    const outsiderHeard = vi.fn();
    const { stop: stopOutsider } = watchWiki(outsiderClient, wikiId, outsiderHeard);
    await vi.waitFor(() => expect(ownerClient.getChannels()[0]?.state).toBe("joined"), { timeout: 10_000 });

    await push(owner, wikiId);
    await vi.waitFor(() => expect(heard).toHaveBeenCalled(), { timeout: 10_000 });
    expect(outsiderHeard).not.toHaveBeenCalled();

    stopOwner();
    stopOutsider();
    await Promise.all([ownerClient.removeAllChannels(), outsiderClient.removeAllChannels()]);
  }, 30_000);
});
