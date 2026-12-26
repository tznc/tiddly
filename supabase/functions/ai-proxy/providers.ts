// Upstream provider adapters: build a streaming request and turn the
// provider's server-sent events into text and usage events.

export type Provider = "anthropic" | "openai" | "openrouter";
export type ProviderKeys = Record<Provider, string>;
export type ToolCall = { id: string; name: string; input: Record<string, unknown> };
export type ToolResult = { id: string; text: string; image_png?: string | null; is_error?: boolean };
export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; content: string; results: ToolResult[] };
export type ToolSpec = { name: string; description: string; schema: Record<string, unknown> };
export type ChatRequest = {
  model: string;
  system?: string;
  messages: ChatMessage[];
  max_tokens?: number;
  tools?: ToolSpec[];
};
export type StreamEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  /** The reply is cut off or the provider failed; sent in place of nothing, after the text. */
  | { type: "error"; error: string }
  /** `input` excludes cached tokens, which are counted as cache writes or reads. */
  | { type: "usage"; input: number; output: number; cacheWrite: number; cacheRead: number };

export const DEFAULT_MAX_TOKENS = 4096;

const OPENAI_URLS: Record<Exclude<Provider, "anthropic">, string> = {
  openai: "https://api.openai.com/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};

const anthropicMessages = (messages: ChatMessage[]) =>
  messages.map((m) => {
    if (m.role === "tool") {
      return {
        role: "user",
        content: m.results.map((r) => ({
          type: "tool_result",
          tool_use_id: r.id,
          is_error: r.is_error ?? false,
          content: [
            ...(r.image_png
              ? [{ type: "image", source: { type: "base64", media_type: "image/png", data: r.image_png } }]
              : []),
            { type: "text", text: r.text },
          ],
        })),
      };
    }
    if (m.role === "assistant" && m.tool_calls?.length) {
      return {
        role: "assistant",
        content: [
          ...(m.content ? [{ type: "text", text: m.content }] : []),
          ...m.tool_calls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.input })),
        ],
      };
    }
    return { role: m.role, content: m.content };
  });

const openaiMessages = (messages: ChatMessage[]): Record<string, unknown>[] =>
  messages.flatMap((m): Record<string, unknown>[] => {
    if (m.role === "tool") return m.results.map((r) => ({ role: "tool", tool_call_id: r.id, content: r.text }));
    if (m.role === "assistant" && m.tool_calls?.length) {
      return [
        {
          role: "assistant",
          content: m.content || null,
          tool_calls: m.tool_calls.map((c) => ({
            id: c.id,
            type: "function",
            function: { name: c.name, arguments: JSON.stringify(c.input) },
          })),
        },
      ];
    }
    return [{ role: m.role, content: m.content }];
  });

export const upstreamRequest = (provider: Provider, upstreamModel: string, chat: ChatRequest, keys: ProviderKeys) => {
  const maxTokens = chat.max_tokens ?? DEFAULT_MAX_TOKENS;
  if (provider === "anthropic") {
    return new Request("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": keys.anthropic, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: upstreamModel,
        // A cache breakpoint with no TTL uses the 5-minute cache; the 1-hour TTL is priced higher.
        system: chat.system ? [{ type: "text", text: chat.system, cache_control: { type: "ephemeral" } }] : undefined,
        messages: anthropicMessages(chat.messages),
        max_tokens: maxTokens,
        stream: true,
        tools: chat.tools?.length
          ? chat.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }))
          : undefined,
      }),
    });
  }
  const converted = openaiMessages(chat.messages);
  const messages = chat.system ? [{ role: "system", content: chat.system }, ...converted] : converted;
  return new Request(OPENAI_URLS[provider], {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${keys[provider]}` },
    body: JSON.stringify({
      model: upstreamModel,
      messages,
      // OpenAI's newer models reject `max_tokens`.
      ...(provider === "openai" ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
      stream: true,
      stream_options: { include_usage: true },
      tools: chat.tools?.length
        ? chat.tools.map((t) => ({
            type: "function",
            function: { name: t.name, description: t.description, parameters: t.schema },
          }))
        : undefined,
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
      const data = block
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("");
      if (data) yield data;
    }
  }
}

const parseInput = (json: string): Record<string, unknown> => {
  try {
    const value = JSON.parse(json || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};

export async function* parseStream(provider: Provider, body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  let input = 0;
  let output = 0;
  let cacheWrite = 0;
  let cacheRead = 0;
  let sawUsage = false;
  let ended = false;
  let failure = "";
  // Tool calls arrive in pieces, by content block (Anthropic) or tool_calls index (OpenAI).
  const calls = new Map<number, { id: string; name: string; json: string }>();
  const call = (index: number) => {
    if (!calls.has(index)) calls.set(index, { id: "", name: "", json: "" });
    return calls.get(index)!;
  };
  try {
    for await (const data of sseData(body)) {
      if (data === "[DONE]") {
        ended = true;
        continue;
      }
      // deno-lint-ignore no-explicit-any
      const e: any = JSON.parse(data);
      const stop = provider === "anthropic" ? e.delta?.stop_reason : e.choices?.[0]?.finish_reason;
      if (stop === "length" || stop === "max_tokens") failure = "The answer was cut off at the model's length limit.";
      ended ||= !!stop || e.type === "message_stop";
      if (e.error) failure = String(e.error.message ?? e.error);
      if (provider === "anthropic") {
        if (e.type === "message_start") {
          const usage = e.message?.usage ?? {};
          input = usage.input_tokens ?? 0;
          output = usage.output_tokens ?? 0;
          cacheWrite = usage.cache_creation_input_tokens ?? 0;
          cacheRead = usage.cache_read_input_tokens ?? 0;
          sawUsage = true;
        } else if (e.type === "content_block_delta" && e.delta?.type === "text_delta") {
          yield { type: "text", text: e.delta.text };
        } else if (e.type === "content_block_start" && e.content_block?.type === "tool_use") {
          Object.assign(call(e.index ?? 0), { id: e.content_block.id, name: e.content_block.name });
        } else if (e.type === "content_block_delta" && e.delta?.type === "input_json_delta") {
          call(e.index ?? 0).json += e.delta.partial_json ?? "";
        } else if (e.type === "message_delta" && e.usage) {
          output = e.usage.output_tokens ?? output;
        }
      } else {
        const text = e.choices?.[0]?.delta?.content;
        if (text) yield { type: "text", text };
        for (const delta of e.choices?.[0]?.delta?.tool_calls ?? []) {
          const entry = call(delta.index ?? 0);
          if (delta.id) entry.id = delta.id;
          if (delta.function?.name) entry.name += delta.function.name;
          if (delta.function?.arguments) entry.json += delta.function.arguments;
        }
        if (e.usage) {
          // OpenAI counts cached tokens inside prompt_tokens.
          cacheRead = e.usage.prompt_tokens_details?.cached_tokens ?? 0;
          input = (e.usage.prompt_tokens ?? 0) - cacheRead;
          output = e.usage.completion_tokens ?? 0;
          sawUsage = true;
        }
      }
    }
  } catch {
    // A dropped or garbled stream. Its usage is incomplete, so the call is settled as before: at zero.
    // After the end of the reply, nothing of the answer is missing.
    if (!ended) {
      yield { type: "error", error: "The answer is incomplete: the response ended early." };
      return;
    }
  }
  for (const [index, c] of [...calls.entries()].sort(([a], [b]) => a - b)) {
    if (c.name) yield { type: "tool_call", id: c.id || `call_${index}`, name: c.name, input: parseInput(c.json) };
  }
  if (sawUsage) yield { type: "usage", input, output, cacheWrite, cacheRead };
  if (!ended) failure ||= "The answer is incomplete: the response ended early.";
  if (failure) yield { type: "error", error: failure };
}
