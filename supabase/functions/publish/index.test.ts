import { assertEquals } from "jsr:@std/assert@1";
import { handleRequest, R2_BUCKET } from "./index.ts";
import type { PublishDb, PublishStore } from "./handler.ts";
import type { RoutesDb } from "./routes.ts";

const db = {
  currentUsername: () => Promise.resolve(null),
  publishedRoutes: () => Promise.resolve([]),
  activeRedirects: () => Promise.resolve([]),
} as unknown as PublishDb & RoutesDb;
const store = { list: () => Promise.resolve([]) } as unknown as PublishStore;
const serviceKey = "service-key";
const getUser = (authorization: string) => Promise.resolve(authorization === "Bearer good" ? "u1" : null);

const post = (body: unknown, authorization?: string) =>
  new Request("http://localhost/publish", {
    method: "POST",
    body: JSON.stringify(body),
    headers: authorization ? { authorization } : {},
  });

Deno.test("rejects requests without a valid user", async () => {
  assertEquals((await handleRequest(post({ action: "begin" }), { getUser, db, store, serviceKey })).status, 401);
  assertEquals((await handleRequest(post({ action: "begin" }, "Bearer bad"), { getUser, db, store, serviceKey })).status, 401);
});

Deno.test("unknown actions are a 400 with CORS headers", async () => {
  const res = await handleRequest(post({ action: "nope" }, "Bearer good"), { getUser, db, store, serviceKey });
  assertEquals(res.status, 400);
  assertEquals(res.headers.get("access-control-allow-origin"), "*");
});

Deno.test("answers CORS preflight", async () => {
  const res = await handleRequest(new Request("http://localhost/publish", { method: "OPTIONS" }), { getUser, db, store, serviceKey });
  assertEquals(res.status, 200);
});

Deno.test("reconcile needs the service role key", async () => {
  const deps = { getUser, db, store, serviceKey };
  assertEquals((await handleRequest(post({ action: "reconcile" }, "Bearer good"), deps)).status, 400);
  assertEquals((await handleRequest(post({ action: "reconcile" }, "Bearer service-key"), deps)).status, 200);
  assertEquals((await handleRequest(post({ action: "reconcile", user: "u1" }, "Bearer service-key"), deps)).status, 200);
});

Deno.test("publishes to the bucket the Worker serves", async () => {
  const wrangler = await Deno.readTextFile(new URL("../../../cloudflare/pub-worker/wrangler.jsonc", import.meta.url));
  assertEquals(wrangler.includes(`"bucket_name": "${R2_BUCKET}"`), true);
});
