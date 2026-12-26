import { assertEquals } from "jsr:@std/assert@1";
import { parseStream, upstreamRequest } from "./providers.ts";
import type { StreamEvent } from "./providers.ts";

const sse = (...events: unknown[]) =>
  new Response(events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("")).body!;

const collect = async (gen: AsyncIterable<StreamEvent>) => {
  const out: StreamEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
};

const KEYS = { anthropic: "sk-ant", openai: "sk-oai", openrouter: "sk-or" };
const CHAT = {
  model: "luna",
  system: "be brief",
  messages: [{ role: "user" as const, content: "hi" }],
  max_tokens: 50,
};

Deno.test("anthropic request uses the messages API with the upstream model", async () => {
  const req = upstreamRequest("anthropic", "claude-x", CHAT, KEYS);
  assertEquals(req.url, "https://api.anthropic.com/v1/messages");
  assertEquals(req.headers.get("x-api-key"), "sk-ant");
  const body = await req.json();
  assertEquals([body.model, body.stream, body.max_tokens], ["claude-x", true, 50]);
  assertEquals(body.system, [{ type: "text", text: "be brief", cache_control: { type: "ephemeral" } }]);
});

Deno.test("anthropic requests without a system prompt send none", async () => {
  const body = await upstreamRequest("anthropic", "claude-x", { ...CHAT, system: undefined }, KEYS).json();
  assertEquals(body.system, undefined);
});

Deno.test("parses anthropic cache writes and reads", async () => {
  const events = await collect(
    parseStream(
      "anthropic",
      sse(
        {
          type: "message_start",
          message: {
            usage: {
              input_tokens: 12,
              output_tokens: 1,
              cache_creation_input_tokens: 300,
              cache_read_input_tokens: 900,
            },
          },
        },
        { type: "message_delta", usage: { output_tokens: 7 } },
        { type: "message_stop" },
      ),
    ),
  );
  assertEquals(events, [{ type: "usage", input: 12, output: 7, cacheWrite: 300, cacheRead: 900 }]);
});

Deno.test("openai cached tokens are billed as cache reads, not input", async () => {
  const events = await collect(
    parseStream(
      "openai",
      sse(
        {
          choices: [],
          usage: { prompt_tokens: 1000, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 800 } },
        },
        "[DONE]",
      ),
    ),
  );
  assertEquals(events, [{ type: "usage", input: 200, output: 3, cacheWrite: 0, cacheRead: 800 }]);
});

Deno.test("openai-compatible requests ask for usage in the stream", async () => {
  const req = upstreamRequest("openrouter", "vendor/model", CHAT, KEYS);
  assertEquals(req.url, "https://openrouter.ai/api/v1/chat/completions");
  assertEquals(req.headers.get("authorization"), "Bearer sk-or");
  const body = await req.json();
  assertEquals(body.messages[0], { role: "system", content: "be brief" });
  assertEquals(body.stream_options, { include_usage: true });
  assertEquals(upstreamRequest("openai", "gpt-x", CHAT, KEYS).url, "https://api.openai.com/v1/chat/completions");
});

Deno.test("openai caps output with max_completion_tokens; openrouter keeps max_tokens", async () => {
  const openai = await upstreamRequest("openai", "gpt-x", CHAT, KEYS).json();
  assertEquals([openai.max_completion_tokens, openai.max_tokens], [50, undefined]);
  const openrouter = await upstreamRequest("openrouter", "vendor/model", CHAT, KEYS).json();
  assertEquals([openrouter.max_tokens, openrouter.max_completion_tokens], [50, undefined]);
});

Deno.test("parses anthropic text and usage", async () => {
  const events = await collect(
    parseStream(
      "anthropic",
      sse(
        { type: "message_start", message: { usage: { input_tokens: 12, output_tokens: 1 } } },
        { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } },
        { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } },
        { type: "message_delta", usage: { output_tokens: 7 } },
        { type: "message_stop" },
        { type: "message_stop" },
      ),
    ),
  );
  assertEquals(events, [
    { type: "text", text: "Hel" },
    { type: "text", text: "lo" },
    { type: "usage", input: 12, output: 7, cacheWrite: 0, cacheRead: 0 },
  ]);
});

Deno.test("parses openai text and the final usage chunk", async () => {
  const events = await collect(
    parseStream(
      "openai",
      sse(
        { choices: [{ delta: { content: "Hi" } }], usage: null },
        { choices: [], usage: { prompt_tokens: 5, completion_tokens: 3 } },
        "[DONE]",
      ),
    ),
  );
  assertEquals(events, [
    { type: "text", text: "Hi" },
    { type: "usage", input: 5, output: 3, cacheWrite: 0, cacheRead: 0 },
  ]);
});

Deno.test("handles events split across chunks", async () => {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"a'));
      c.enqueue(enc.encode('b"}}]}\n\ndata: [DONE]\n\n'));
      c.close();
    },
  });
  assertEquals(await collect(parseStream("openai", body)), [{ type: "text", text: "ab" }]);
});

const TOOL_CHAT = {
  model: "luna",
  messages: [
    { role: "user" as const, content: "List plugins" },
    { role: "assistant" as const, content: "", tool_calls: [{ id: "t1", name: "plugin_list", input: { query: "x" } }] },
    { role: "tool" as const, content: "", results: [{ id: "t1", text: "[]", image_png: "AAAA", is_error: false }] },
  ],
  tools: [{ name: "plugin_list", description: "List plugins", schema: { type: "object" } }],
};

Deno.test("anthropic requests carry tools, tool_use and tool_result blocks", async () => {
  const body = await upstreamRequest("anthropic", "claude-x", TOOL_CHAT, KEYS).json();
  assertEquals(body.tools, [{ name: "plugin_list", description: "List plugins", input_schema: { type: "object" } }]);
  assertEquals(body.messages[1].content, [{ type: "tool_use", id: "t1", name: "plugin_list", input: { query: "x" } }]);
  assertEquals(body.messages[2], {
    role: "user",
    content: [
      {
        type: "tool_result",
        tool_use_id: "t1",
        is_error: false,
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
          { type: "text", text: "[]" },
        ],
      },
    ],
  });
});

Deno.test("openai requests carry function tools, tool_calls and tool messages", async () => {
  const body = await upstreamRequest("openai", "gpt-x", TOOL_CHAT, KEYS).json();
  assertEquals(body.tools[0], {
    type: "function",
    function: { name: "plugin_list", description: "List plugins", parameters: { type: "object" } },
  });
  assertEquals(body.messages[1].tool_calls, [
    { id: "t1", type: "function", function: { name: "plugin_list", arguments: '{"query":"x"}' } },
  ]);
  assertEquals(body.messages[2], { role: "tool", tool_call_id: "t1", content: "[]" });
});

Deno.test("plain chats send no tools", async () => {
  assertEquals((await upstreamRequest("openai", "gpt-x", CHAT, KEYS).json()).tools, undefined);
  assertEquals((await upstreamRequest("anthropic", "claude-x", CHAT, KEYS).json()).tools, undefined);
});

Deno.test("parses anthropic tool calls streamed in pieces", async () => {
  const events = await collect(
    parseStream(
      "anthropic",
      sse(
        { type: "message_start", message: { usage: { input_tokens: 2, output_tokens: 1 } } },
        { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "plugin_list" } },
        { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"query":' } },
        { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '"x"}' } },
        { type: "message_delta", usage: { output_tokens: 4 } },
        { type: "message_stop" },
      ),
    ),
  );
  assertEquals(events, [
    { type: "tool_call", id: "t1", name: "plugin_list", input: { query: "x" } },
    { type: "usage", input: 2, output: 4, cacheWrite: 0, cacheRead: 0 },
  ]);
});

Deno.test("parses openai tool calls streamed in pieces", async () => {
  const events = await collect(
    parseStream(
      "openai",
      sse(
        {
          choices: [
            { delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "plugin_list", arguments: "" } }] } },
          ],
        },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{}" } }] } }] },
        { choices: [], usage: { prompt_tokens: 5, completion_tokens: 3 } },
        "[DONE]",
      ),
    ),
  );
  assertEquals(events, [
    { type: "tool_call", id: "c1", name: "plugin_list", input: {} },
    { type: "usage", input: 5, output: 3, cacheWrite: 0, cacheRead: 0 },
  ]);
});

Deno.test("parseStream reports a cut-off or failed reply as an error", async () => {
  const errorOf = async (provider: "anthropic" | "openai", ...events: unknown[]) =>
    (await collect(parseStream(provider, sse(...events)))).find((e) => e.type === "error")?.error ?? "";
  const piece = { choices: [{ delta: { content: "Hal" } }] };
  for (const [got, want] of [
    [await errorOf("openai", { choices: [{ delta: {}, finish_reason: "length" }] }, "[DONE]"), "length limit"],
    [await errorOf("anthropic", { type: "message_delta", delta: { stop_reason: "max_tokens" } }), "length limit"],
    [await errorOf("openai", piece), "ended early"],
    [await errorOf("openai", { error: "model ran out of memory" }), "out of memory"],
    [await errorOf("anthropic", { type: "error", error: { message: "Overloaded" } }), "Overloaded"],
    [await errorOf("openai", piece, "not json"), "ended early"],
  ]) {
    assertEquals(got.includes(want), true, `${want}: ${got}`);
  }
  assertEquals(await errorOf("openai", piece, "[DONE]"), "");
});

Deno.test("parseStream keeps a finished reply when the connection drops after it", async () => {
  const chunks = [
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "plugin_list" } },
    { type: "message_delta", delta: { stop_reason: "tool_use" } },
  ].map((e) => new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => (chunks.length ? controller.enqueue(chunks.shift()!) : controller.error(new Error("reset"))),
  });
  assertEquals(await collect(parseStream("anthropic", body)), [
    { type: "tool_call", id: "t1", name: "plugin_list", input: {} },
  ]);
});
