import { assertEquals } from "jsr:@std/assert@1";
import { handleRequest } from "./index.ts";
import type { PublishDb, PublishStore } from "./handler.ts";

const db = {} as PublishDb;
const store = {} as PublishStore;
const getUser = (authorization: string) => Promise.resolve(authorization === "Bearer good" ? "u1" : null);

const post = (body: unknown, authorization?: string) =>
  new Request("http://localhost/publish", {
    method: "POST",
    body: JSON.stringify(body),
    headers: authorization ? { authorization } : {},
  });

Deno.test("rejects requests without a valid user", async () => {
  assertEquals((await handleRequest(post({ action: "begin" }), { getUser, db, store })).status, 401);
  assertEquals((await handleRequest(post({ action: "begin" }, "Bearer bad"), { getUser, db, store })).status, 401);
});

Deno.test("unknown actions are a 400 with CORS headers", async () => {
  const res = await handleRequest(post({ action: "nope" }, "Bearer good"), { getUser, db, store });
  assertEquals(res.status, 400);
  assertEquals(res.headers.get("access-control-allow-origin"), "*");
});

Deno.test("answers CORS preflight", async () => {
  const res = await handleRequest(new Request("http://localhost/publish", { method: "OPTIONS" }), { getUser, db, store });
  assertEquals(res.status, 200);
});
