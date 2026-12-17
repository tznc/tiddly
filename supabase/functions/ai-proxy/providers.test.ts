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
const CHAT = { model: "luna", system: "be brief", messages: [{ role: "user" as const, content: "hi" }], max_tokens: 50 };

Deno.test("anthropic request uses the messages API with the upstream model", async () => {
  const req = upstreamRequest("anthropic", "claude-x", CHAT, KEYS);
  assertEquals(req.url, "https://api.anthropic.com/v1/messages");
  assertEquals(req.headers.get("x-api-key"), "sk-ant");
  const body = await req.json();
  assertEquals([body.model, body.system, body.stream, body.max_tokens], ["claude-x", "be brief", true, 50]);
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
  const openai = await upstreamRequest("openai", "gpt-5.6-luna", CHAT, KEYS).json();
  assertEquals([openai.max_completion_tokens, openai.max_tokens], [50, undefined]);
  const openrouter = await upstreamRequest("openrouter", "vendor/model", CHAT, KEYS).json();
  assertEquals([openrouter.max_tokens, openrouter.max_completion_tokens], [50, undefined]);
});

Deno.test("parses anthropic text and usage", async () => {
  const events = await collect(parseStream("anthropic", sse(
    { type: "message_start", message: { usage: { input_tokens: 12, output_tokens: 1 } } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } },
    { type: "message_delta", usage: { output_tokens: 7 } },
    { type: "message_stop" },
  )));
  assertEquals(events, [
    { type: "text", text: "Hel" },
    { type: "text", text: "lo" },
    { type: "usage", input: 12, output: 7 },
  ]);
});

Deno.test("parses openai text and the final usage chunk", async () => {
  const events = await collect(parseStream("openai", sse(
    { choices: [{ delta: { content: "Hi" } }], usage: null },
    { choices: [], usage: { prompt_tokens: 5, completion_tokens: 3 } },
    "[DONE]",
  )));
  assertEquals(events, [{ type: "text", text: "Hi" }, { type: "usage", input: 5, output: 3 }]);
});

Deno.test("handles events split across chunks", async () => {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"a'));
      c.enqueue(enc.encode('b"}}]}\n\n'));
      c.close();
    },
  });
  assertEquals(await collect(parseStream("openai", body)), [{ type: "text", text: "ab" }]);
});
