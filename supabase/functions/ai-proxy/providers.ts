// Upstream provider adapters: build a streaming request and turn the
// provider's server-sent events into text and usage events.

export type Provider = "anthropic" | "openai" | "openrouter";
export type ProviderKeys = Record<Provider, string>;
export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ChatRequest = { model: string; system?: string; messages: ChatMessage[]; max_tokens?: number };
export type StreamEvent = { type: "text"; text: string } | { type: "usage"; input: number; output: number };

export const DEFAULT_MAX_TOKENS = 4096;

const OPENAI_URLS: Record<Exclude<Provider, "anthropic">, string> = {
  openai: "https://api.openai.com/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};

export const upstreamRequest = (provider: Provider, upstreamModel: string, chat: ChatRequest, keys: ProviderKeys) => {
  const maxTokens = chat.max_tokens ?? DEFAULT_MAX_TOKENS;
  if (provider === "anthropic") {
    return new Request("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": keys.anthropic, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: upstreamModel,
        system: chat.system,
        messages: chat.messages,
        max_tokens: maxTokens,
        stream: true,
      }),
    });
  }
  const messages = chat.system ? [{ role: "system", content: chat.system }, ...chat.messages] : chat.messages;
  return new Request(OPENAI_URLS[provider], {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${keys[provider]}` },
    body: JSON.stringify({
      model: upstreamModel,
      messages,
      // OpenAI's GPT-5-family models reject `max_tokens`.
      ...(provider === "openai" ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
      stream: true,
      stream_options: { include_usage: true },
    }),
  });
};

async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      if (data) yield data;
    }
  }
}

export async function* parseStream(provider: Provider, body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  let input = 0;
  let output = 0;
  let sawUsage = false;
  for await (const data of sseData(body)) {
    if (data === "[DONE]") continue;
    // deno-lint-ignore no-explicit-any
    const e: any = JSON.parse(data);
    if (provider === "anthropic") {
      if (e.type === "message_start") {
        input = e.message?.usage?.input_tokens ?? 0;
        output = e.message?.usage?.output_tokens ?? 0;
        sawUsage = true;
      } else if (e.type === "content_block_delta" && e.delta?.type === "text_delta") {
        yield { type: "text", text: e.delta.text };
      } else if (e.type === "message_delta" && e.usage) {
        output = e.usage.output_tokens ?? output;
      }
    } else {
      const text = e.choices?.[0]?.delta?.content;
      if (text) yield { type: "text", text };
      if (e.usage) {
        input = e.usage.prompt_tokens ?? 0;
        output = e.usage.completion_tokens ?? 0;
        sawUsage = true;
      }
    }
  }
  if (sawUsage) yield { type: "usage", input, output };
}
