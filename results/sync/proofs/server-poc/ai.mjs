import { handleProxy } from "./ai/handler.ts";
const enc = new TextEncoder();
const sse = (o) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
for (const provider of ["openai", "anthropic"]) {
  const chunks = provider === "openai"
    ? [...Array(50)].map(() => sse({ choices: [{ delta: { content: "word " } }] })).concat(sse({ choices: [], usage: { prompt_tokens: 100000, completion_tokens: 4000 } }))
    : [sse({ type: "message_start", message: { usage: { input_tokens: 100000, output_tokens: 1 } } })].concat([...Array(50)].map(() => sse({ type: "content_block_delta", delta: { type: "text_delta", text: "word " } })), sse({ type: "message_delta", usage: { output_tokens: 4000 } }));
  let i = 0, done;
  const upstream = new ReadableStream({ pull: async (c) => { await new Promise((r) => setTimeout(r, 1)); i < chunks.length ? c.enqueue(chunks[i++]) : c.close(); } }, { highWaterMark: 0 });
  const settled = new Promise((r) => (done = r));
  const res = await handleProxy({ model: "m", messages: [{ role: "user", content: "hi" }] }, "u", {
    model: async () => ({ provider, upstream_model: "x", max_input_tokens: null }),
    reserve: async () => ({ usageId: 1, plan: "sync", remaining: null }),
    settle: async (_id, input, output) => { done({ input, output }); return null; },
    fetch: async () => new Response(upstream),
  }, { openai: "x", anthropic: "x" });
  const reader = res.body.getReader();
  let got = 0;
  while (got < 49) { await reader.read(); got++; }
  await reader.cancel();
  console.log(provider, "client read", got, "text events, then closed; settled as", JSON.stringify(await settled));
}
