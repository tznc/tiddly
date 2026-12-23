import { assertEquals } from "jsr:@std/assert@1";
import { handleRequest } from "./index.ts";
import type { MeterDeps } from "./handler.ts";

const deps: MeterDeps = {
  pending: () => Promise.resolve([]),
  sendEvent: () => Promise.resolve(),
  markReported: () => Promise.resolve(),
};
const opts = { deps, serviceKey: "svc" };
const post = (authorization?: string) =>
  new Request("http://localhost/ai-meter", { method: "POST", headers: authorization ? { authorization } : {} });

Deno.test("only the service role may run the reporter", async () => {
  assertEquals((await handleRequest(post(), opts)).status, 401);
  assertEquals((await handleRequest(post("Bearer user-jwt"), opts)).status, 401);
});

Deno.test("returns the report counts", async () => {
  const res = await handleRequest(post("Bearer svc"), opts);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { reported: 0, failed: 0 });
});
