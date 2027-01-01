import { assertEquals } from "jsr:@std/assert@1";
import { handleProxy, type ProxyDeps, QuotaError } from "./handler.ts";

const KEYS = { anthropic: "k", openai: "k", openrouter: "k" };
const BODY = { model: "luna", messages: [{ role: "user", content: "hello there" }], max_tokens: 100 };

const upstreamOk = () =>
  new Response(
    [
      { type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 0 } } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } },
      { type: "message_delta", usage: { output_tokens: 4 } },
    ]
      .map((e) => `data: ${JSON.stringify(e)}\n\n`)
      .join(""),
  );

const fakeDeps = (over: Partial<ProxyDeps> = {}) => {
  const calls: string[] = [];
  const deps: ProxyDeps = {
    model: (id) =>
      Promise.resolve(
        id === "luna"
          ? { provider: "anthropic", upstream_model: "up-luna", max_input_tokens: null }
          : id === "small"
            ? { provider: "anthropic", upstream_model: "up-small", max_input_tokens: 10 }
            : null,
      ),
    reserve: (user, model, estimate) => {
      calls.push(`reserve:${user}:${model}:${estimate}`);
      return Promise.resolve({ usageId: 7, plan: "sync", remaining: 1000 });
    },
    settle: (id, input, output, cacheWrite, cacheRead) => {
      calls.push(`settle:${id}:${input}:${output}:${cacheWrite}:${cacheRead}`);
      return Promise.resolve(987);
    },
    fetch: () => Promise.resolve(upstreamOk()),
    ...over,
  };
  return { deps, calls };
};

const events = async (res: Response) =>
  (await res.text())
    .split("\n\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l.replace(/^data: /, "")));

Deno.test("rejects malformed bodies", async () => {
  const { deps } = fakeDeps();
  assertEquals((await handleProxy({ model: "luna" }, "u1", deps, KEYS)).status, 400);
  assertEquals((await handleProxy({ model: 1, messages: [] }, "u1", deps, KEYS)).status, 400);
});

Deno.test("prompts over the model's input cap are refused before reserving", async () => {
  const { deps, calls } = fakeDeps();
  const long = { ...BODY, model: "small", messages: [{ role: "user", content: "x".repeat(41) }] };
  const res = await handleProxy(long, "u1", deps, KEYS);
  assertEquals(res.status, 413);
  assertEquals(await res.json(), { error: "prompt is over this model's 10-token input limit" });
  assertEquals(calls, []);
  const fits = await handleProxy({ ...long, messages: [{ role: "user", content: "x".repeat(40) }] }, "u1", deps, KEYS);
  assertEquals(fits.status, 200);
  await fits.body?.cancel();
});

Deno.test("cache tokens are settled with the call", async () => {
  const upstream = () =>
    Promise.resolve(
      new Response(
        [
          {
            type: "message_start",
            message: {
              usage: { input_tokens: 9, output_tokens: 0, cache_creation_input_tokens: 5, cache_read_input_tokens: 6 },
            },
          },
          { type: "message_delta", usage: { output_tokens: 4 } },
        ]
          .map((e) => `data: ${JSON.stringify(e)}\n\n`)
          .join(""),
      ),
    );
  const { deps, calls } = fakeDeps({ fetch: upstream });
  await (await handleProxy(BODY, "u1", deps, KEYS)).text();
  assertEquals(calls.at(-1), "settle:7:9:4:5:6");
});

Deno.test("unknown models are 404", async () => {
  const { deps } = fakeDeps();
  assertEquals((await handleProxy({ ...BODY, model: "nope" }, "u1", deps, KEYS)).status, 404);
});

Deno.test("quota refusals become 402 with an upgrade hint", async () => {
  const { deps } = fakeDeps({
    reserve: () => Promise.reject(new QuotaError(402, "hosted AI requires the Sync or Pro plan")),
  });
  const res = await handleProxy(BODY, "u1", deps, KEYS);
  assertEquals(res.status, 402);
  assertEquals(await res.json(), { error: "hosted AI requires the Sync or Pro plan", upgrade: true });
});

Deno.test("a reached spend limit is 429 with a spend-limit hint", async () => {
  const { deps } = fakeDeps({ reserve: () => Promise.reject(new QuotaError(429, "monthly AI spend limit reached")) });
  const res = await handleProxy(BODY, "u1", deps, KEYS);
  assertEquals(res.status, 429);
  assertEquals(await res.json(), { error: "monthly AI spend limit reached", spendLimit: true });
});

Deno.test("streams text, settles actual usage and reports remaining quota", async () => {
  const { deps, calls } = fakeDeps();
  const res = await handleProxy(BODY, "u1", deps, KEYS);
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("content-type"), "text/event-stream");
  assertEquals(res.headers.get("x-tiddly-plan"), "sync");
  assertEquals(res.headers.get("x-tiddly-quota-remaining"), "1000");
  assertEquals(await events(res), [
    { type: "text", text: "Hi" },
    { type: "done", input_tokens: 9, output_tokens: 4, remaining: 987 },
  ]);
  assertEquals(calls, ["reserve:u1:luna:103", "settle:7:9:4:0:0"]);
});

Deno.test("sync and pro plans have no remaining header", async () => {
  const { deps } = fakeDeps({ reserve: () => Promise.resolve({ usageId: 1, plan: "pro", remaining: null }) });
  const res = await handleProxy(BODY, "u1", deps, KEYS);
  assertEquals(res.headers.get("x-tiddly-quota-remaining"), null);
  await res.body?.cancel();
});

Deno.test("upstream failure releases the reservation", async () => {
  const { deps, calls } = fakeDeps({ fetch: () => Promise.resolve(new Response("overloaded", { status: 529 })) });
  const res = await handleProxy(BODY, "u1", deps, KEYS);
  assertEquals(res.status, 502);
  assertEquals(calls.at(-1), "settle:7:0:0:0:0");
});

Deno.test("meters the call once it is settled", async () => {
  const metered: number[] = [];
  const { deps, calls } = fakeDeps({ meter: (id) => void metered.push(id) });
  await (await handleProxy(BODY, "u1", deps, KEYS)).text();
  assertEquals(calls.at(-1), "settle:7:9:4:0:0");
  assertEquals(metered, [7]);
});

Deno.test("a failed upstream call bills nothing, so it is not metered", async () => {
  const metered: number[] = [];
  const { deps } = fakeDeps({
    fetch: () => Promise.resolve(new Response("overloaded", { status: 529 })),
    meter: (id) => void metered.push(id),
  });
  assertEquals((await handleProxy(BODY, "u1", deps, KEYS)).status, 502);
  assertEquals(metered, []);
});

Deno.test("a failed settle is not metered", async () => {
  const metered: number[] = [];
  const { deps } = fakeDeps({
    settle: () => Promise.reject(new Error("db down")),
    meter: (id) => void metered.push(id),
  });
  await (await handleProxy(BODY, "u1", deps, KEYS)).text().catch(() => {});
  assertEquals(metered, []);
});

Deno.test("passes tool turns and tools upstream and streams tool calls back", async () => {
  let sent: Record<string, unknown> = {};
  const upstream = [
    { type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t2", name: "plugin_guide" } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{}" } },
    { type: "message_delta", usage: { output_tokens: 4 } },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join("");
  const { deps } = fakeDeps({
    fetch: async (req) => {
      sent = await req.json();
      return new Response(upstream);
    },
  });
  const body = {
    model: "luna",
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "", tool_calls: [{ id: "t1", name: "plugin_list", input: {} }] },
      { role: "tool", content: "", results: [{ id: "t1", text: "[]", image_png: null, is_error: false }] },
    ],
    tools: [{ name: "plugin_guide", description: "Guide", schema: { type: "object" } }],
  };
  const res = await handleProxy(body, "u1", deps, KEYS);
  assertEquals(res.status, 200);
  assertEquals((sent.tools as unknown[]).length, 1);
  assertEquals((sent.messages as unknown[]).length, 3);
  assertEquals(await events(res), [
    { type: "tool_call", id: "t2", name: "plugin_guide", input: {} },
    { type: "done", input_tokens: 9, output_tokens: 4, remaining: 987 },
  ]);
});

Deno.test("rejects malformed tool turns and tools", async () => {
  const { deps } = fakeDeps();
  const bad = [
    { ...BODY, messages: [{ role: "tool", content: "", results: "nope" }] },
    { ...BODY, messages: [{ role: "assistant", content: "", tool_calls: [{ id: 1 }] }] },
    { ...BODY, tools: [{ name: "x" }] },
  ];
  for (const body of bad) assertEquals((await handleProxy(body, "u1", deps, KEYS)).status, 400);
});

const sse = (...list: unknown[]) =>
  new TextEncoder().encode(list.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""));
const start = { type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 1 } } };
const delta = (text: string) => ({ type: "content_block_delta", delta: { type: "text_delta", text } });
const usage = { type: "message_delta", usage: { output_tokens: 4 } };

const liveCall = async (over: Partial<ProxyDeps> = {}) => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const state = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (upstream = c),
    cancel: () => void (state.cancelled = true),
  });
  const settled = Promise.withResolvers<void>();
  const calls: string[] = [];
  const metered: number[] = [];
  const kept: Promise<unknown>[] = [];
  const { deps } = fakeDeps({
    fetch: () => Promise.resolve(new Response(body)),
    settle: (id, input, output, cacheWrite, cacheRead) => {
      calls.push(`settle:${id}:${input}:${output}:${cacheWrite}:${cacheRead}`);
      settled.resolve();
      return Promise.resolve(987);
    },
    meter: (id) => void metered.push(id),
    waitUntil: (p) => void kept.push(p),
    ...over,
  });
  const res = await handleProxy(BODY, "u1", deps, KEYS);
  return { res, upstream, state, calls, metered, kept, settled: settled.promise };
};

Deno.test("a client that leaves early is billed the upstream's usage, once", async () => {
  const call = await liveCall();
  const reader = call.res.body!.getReader();
  call.upstream.enqueue(sse(start, delta("Hi")));
  await reader.read();
  await reader.cancel();
  call.upstream.enqueue(sse(delta(" there")));
  call.upstream.enqueue(sse(usage));
  call.upstream.close();
  await call.settled;
  await Promise.all(call.kept);
  assertEquals(call.calls, ["settle:7:9:4:0:0"]);
  assertEquals(call.kept.length, 1);
  assertEquals(call.metered, [7]);
});

Deno.test("a reply that breaks off without usage is billed on the text seen", async () => {
  const call = await liveCall();
  call.upstream.enqueue(sse(start, delta("Hello there")));
  const reader = call.res.body!.getReader();
  await reader.read();
  call.upstream.error(new Error("connection reset"));
  while (!(await reader.read()).done);
  assertEquals(call.calls, ["settle:7:3:3:0:0"]);
});

Deno.test("the drain limit stops the upstream and bills the text seen", async () => {
  const call = await liveCall({ drainMs: 5 });
  const reader = call.res.body!.getReader();
  call.upstream.enqueue(sse(start, delta("Hello there")));
  await reader.read();
  await reader.cancel();
  await call.settled;
  await Promise.all(call.kept);
  assertEquals(call.calls, ["settle:7:3:3:0:0"]);
  assertEquals(call.state.cancelled, true);
});

Deno.test("the drain limit with nothing seen bills the reservation's estimate", async () => {
  const call = await liveCall({ drainMs: 5 });
  await call.res.body!.cancel();
  await call.settled;
  assertEquals(call.calls, ["settle:7:3:100:0:0"]);
});
