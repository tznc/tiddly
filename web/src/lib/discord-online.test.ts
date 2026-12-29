import assert from "node:assert/strict";
import { test } from "node:test";
import { onlineCount } from "./discord-online.ts";

const reply =
  (body: unknown, status = 200) =>
  async () =>
    new Response(JSON.stringify(body), { status });

test("onlineCount asks Discord about the invite and returns how many members are online", async () => {
  const asked: string[] = [];
  const count = await onlineCount(async (url) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ approximate_presence_count: 42 }));
  });
  assert.equal(count, 42);
  assert.deepEqual(asked, ["https://discord.com/api/v10/invites/cR2FM6GH6H?with_counts=true"]);
});

test("onlineCount is null when Discord fails, is unreachable or sends no count", async () => {
  assert.equal(await onlineCount(reply({ approximate_presence_count: 42 }, 429)), null);
  assert.equal(await onlineCount(reply({})), null);
  assert.equal(await onlineCount(() => Promise.reject(new TypeError("Failed to fetch"))), null);
  assert.equal(await onlineCount(async () => new Response("<html>")), null);
});
