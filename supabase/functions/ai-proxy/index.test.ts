import { assertEquals } from "jsr:@std/assert@1";
import { createClient } from "npm:@supabase/supabase-js@2";
import { dbDeps, handleRequest } from "./index.ts";

const KEYS = { anthropic: "k", openai: "k", openrouter: "k" };
const post = (body: unknown, authorization?: string) =>
  new Request("http://localhost/ai-proxy", {
    method: "POST",
    body: JSON.stringify(body),
    headers: authorization ? { authorization } : {},
  });

const noDb = {
  model: () => Promise.reject(new Error("unused")),
  reserve: () => Promise.reject(new Error("unused")),
  settle: () => Promise.reject(new Error("unused")),
  fetch: () => Promise.reject(new Error("unused")),
};
const getUserId = (a: string) => Promise.resolve(a === "Bearer good" ? "u1" : null);

Deno.test("rejects requests without a valid user", async () => {
  assertEquals((await handleRequest(post({}), { getUserId, deps: noDb, keys: KEYS })).status, 401);
  assertEquals((await handleRequest(post({}, "Bearer bad"), { getUserId, deps: noDb, keys: KEYS })).status, 401);
});

Deno.test("answers CORS preflight", async () => {
  const res = await handleRequest(new Request("http://localhost/ai-proxy", { method: "OPTIONS" }), {
    getUserId,
    deps: noDb,
    keys: KEYS,
  });
  assertEquals(res.status, 200);
});

// Runs against the local stack (`npx supabase start`):
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... deno test -A
// The provider is faked; reserve, settle and quota checks hit real Postgres.
const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

Deno.test({
  name: "local stack: a free user is refused; a Sync user is metered up to the spend limit",
  ignore: !url || !serviceKey,
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const db = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const { data: created } = await db.auth.admin.createUser({ email: `ai-${crypto.randomUUID()}@test.local` });
    const userId = created.user!.id;
    const modelId = `test-${crypto.randomUUID()}`;
    await db.from("ai_models").insert({
      id: modelId,
      provider: "anthropic",
      upstream_model: "fake",
      tier: "sync",
      input_usd_per_mtok: 1,
      output_usd_per_mtok: 5,
    });
    const upstream = () =>
      Promise.resolve(
        new Response(
          [
            { type: "message_start", message: { usage: { input_tokens: 50000, output_tokens: 0 } } },
            { type: "content_block_delta", delta: { type: "text_delta", text: "ok" } },
            { type: "message_delta", usage: { output_tokens: 100000 } },
          ]
            .map((e) => `data: ${JSON.stringify(e)}\n\n`)
            .join(""),
        ),
      );
    const deps = { ...dbDeps(db), fetch: upstream };
    const getUser = () => Promise.resolve(userId);
    const chat = { model: modelId, messages: [{ role: "user", content: "hi" }], max_tokens: 1000 };

    try {
      const refused = await handleRequest(post(chat, "Bearer x"), { getUserId: getUser, deps, keys: KEYS });
      assertEquals(refused.status, 402);
      assertEquals(await refused.json(), { error: "hosted AI requires the Sync or Pro plan", upgrade: true });

      await db.from("entitlements").insert({
        user_id: userId,
        status: "active",
        plan: "sync",
        current_period_end: new Date(Date.now() + 86_400_000).toISOString(),
      });
      const first = await handleRequest(post(chat, "Bearer x"), { getUserId: getUser, deps, keys: KEYS });
      assertEquals(first.status, 200);
      assertEquals(first.headers.get("x-tiddly-plan"), "sync");
      const done = (await first.text())
        .trim()
        .split("\n\n")
        .map((l) => JSON.parse(l.slice(6)))
        .at(-1);
      assertEquals(done, { type: "done", input_tokens: 50000, output_tokens: 100000, remaining: null });

      await db.from("ai_spend_limits").insert({ user_id: userId, limit_usd: 0.5 });
      const capped = await handleRequest(post(chat, "Bearer x"), { getUserId: getUser, deps, keys: KEYS });
      assertEquals(capped.status, 429);
      assertEquals(await capped.json(), { error: "monthly AI spend limit reached", spendLimit: true });
    } finally {
      await db.from("ai_usage").delete().eq("user_id", userId);
      await db.from("ai_models").delete().eq("id", modelId);
      await db.auth.admin.deleteUser(userId);
    }
  },
});
