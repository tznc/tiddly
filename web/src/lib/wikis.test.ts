import assert from "node:assert/strict";
import { test } from "node:test";
import { type WikiClient, loadWikis } from "./wikis.ts";

const client = (data: unknown, error: unknown = null): WikiClient & { calls: string[] } => {
  const calls: string[] = [];
  return { calls, rpc: (name) => (calls.push(name), Promise.resolve({ data, error })) };
};

const row = (over: Record<string, unknown>) => ({
  wiki_id: "11111111-1111-1111-1111-111111111111",
  slug: "thesis",
  name: "My Thesis",
  role: "owner",
  owner_username: "alice",
  last_change_at: "2026-12-02T10:00:00Z",
  ...over,
});

test("loadWikis reads my_wikis with app and web links", async () => {
  const c = client([row({})]);
  const [wiki] = await loadWikis(c);
  assert.deepEqual(c.calls, ["my_wikis"]);
  assert.deepEqual(wiki, {
    id: "11111111-1111-1111-1111-111111111111",
    name: "My Thesis",
    role: "owner",
    owner: "alice",
    lastChangeAt: new Date("2026-12-02T10:00:00Z"),
    appUrl: "tiddly://wiki/11111111-1111-1111-1111-111111111111",
    webUrl: "/app/?wiki=alice/thesis",
  });
});

test("a wiki with no name falls back to its slug", async () => {
  const [wiki] = await loadWikis(client([row({ name: null })]));
  assert.equal(wiki?.name, "thesis");
});

test("a wiki whose owner has no username opens on the web by its id", async () => {
  const [wiki] = await loadWikis(client([row({ owner_username: null })]));
  assert.equal(wiki?.webUrl, "/app/?wiki=11111111-1111-1111-1111-111111111111");
  assert.equal(wiki?.owner, null);
});

test("wikis sort by last change, newest first, never-synced last", async () => {
  const wikis = await loadWikis(
    client([
      row({ wiki_id: "a", slug: "old", last_change_at: "2026-11-01T00:00:00Z" }),
      row({ wiki_id: "b", slug: "never", last_change_at: null }),
      row({ wiki_id: "c", slug: "new", last_change_at: "2026-12-10T00:00:00Z" }),
    ]),
  );
  assert.deepEqual(
    wikis.map((w) => w.id),
    ["c", "a", "b"],
  );
  assert.equal(wikis[2]?.lastChangeAt, null);
});

test("loadWikis throws the RPC error message", async () => {
  await assert.rejects(loadWikis(client(null, { message: "boom" })), /boom/);
});
