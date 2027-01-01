// Hosted model access. Reserves quota for the call, streams the upstream reply
// to the client as `data: {type: "text" | "done"}` events, then records the
// provider's reported usage. Only the Sync and Pro plans may use hosted
// models; they are metered with no token ceiling.

import {
  type ChatMessage,
  type ChatRequest,
  type ToolSpec,
  DEFAULT_MAX_TOKENS,
  parseStream,
  type Provider,
  type ProviderKeys,
  upstreamRequest,
} from "./providers.ts";

export class QuotaError extends Error {
  constructor(
    readonly status: 402 | 404 | 429,
    message: string,
  ) {
    super(message);
  }
}

export type Reservation = { usageId: number; plan: "sync" | "pro"; remaining: number | null };

export type ProxyDeps = {
  model: (
    id: string,
  ) => Promise<{ provider: Provider; upstream_model: string; max_input_tokens: number | null } | null>;
  reserve: (userId: string, modelId: string, estimate: number) => Promise<Reservation>;
  settle: (
    usageId: number,
    input: number,
    output: number,
    cacheWrite: number,
    cacheRead: number,
  ) => Promise<number | null>;
  fetch: (req: Request) => Promise<Response>;
  /** Sends the settled call to Stripe in the background; must not throw. */
  meter?: (usageId: number) => void;
  /** Keeps the worker alive until the promise ends. */
  waitUntil?: (p: Promise<unknown>) => void;
  /** How long to keep reading the upstream after the client leaves. */
  drainMs?: number;
};

const DRAIN_MS = 120_000;

export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-expose-headers": "x-tiddly-plan, x-tiddly-quota-remaining",
};

const json = (body: unknown, status: number) => Response.json(body, { status, headers: CORS });

// deno-lint-ignore no-explicit-any
const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

const isToolCall = (c: unknown) =>
  isObject(c) && typeof c.id === "string" && typeof c.name === "string" && isObject(c.input);
const isToolResult = (r: unknown) => isObject(r) && typeof r.id === "string" && typeof r.text === "string";

const isMessage = (m: unknown): m is ChatMessage => {
  if (!isObject(m) || typeof m.content !== "string") return false;
  if (m.role === "user") return true;
  if (m.role === "assistant")
    return m.tool_calls === undefined || (Array.isArray(m.tool_calls) && m.tool_calls.every(isToolCall));
  if (m.role === "tool") return Array.isArray(m.results) && m.results.every(isToolResult);
  return false;
};

const isToolSpec = (t: unknown): t is ToolSpec =>
  isObject(t) && typeof t.name === "string" && typeof t.description === "string" && isObject(t.schema);

const parseChat = (body: unknown): ChatRequest | null => {
  const b = body as Partial<ChatRequest> | null;
  if (!b || typeof b.model !== "string" || !Array.isArray(b.messages) || b.messages.length === 0) return null;
  if (!b.messages.every(isMessage)) return null;
  if (b.system !== undefined && typeof b.system !== "string") return null;
  if (b.max_tokens !== undefined && !(Number.isInteger(b.max_tokens) && b.max_tokens > 0)) return null;
  if (b.tools !== undefined && !(Array.isArray(b.tools) && b.tools.every(isToolSpec))) return null;
  return { model: b.model, system: b.system, messages: b.messages, max_tokens: b.max_tokens, tools: b.tools };
};

// Rough estimate (about 4 characters per token) of the prompt size, used for
// the model's input cap and the reservation. The call is billed on the
// provider's reported usage.
const estimateInputTokens = (chat: ChatRequest) => {
  const chars =
    (chat.system ?? "").length +
    (chat.tools ? JSON.stringify(chat.tools).length : 0) +
    chat.messages.reduce(
      (n, m) =>
        n +
        m.content.length +
        (m.role === "tool" ? JSON.stringify(m.results).length : 0) +
        (m.role === "assistant" && m.tool_calls ? JSON.stringify(m.tool_calls).length : 0),
      0,
    );
  return Math.ceil(chars / 4);
};

export const handleProxy = async (body: unknown, userId: string, deps: ProxyDeps, keys: ProviderKeys) => {
  const chat = parseChat(body);
  if (!chat)
    return json({ error: "expected { model, messages: [{ role, content }], system?, max_tokens?, tools? }" }, 400);
  const model = await deps.model(chat.model);
  if (!model) return json({ error: "unknown model" }, 404);
  const inputTokens = estimateInputTokens(chat);
  if (model.max_input_tokens !== null && inputTokens > model.max_input_tokens) {
    return json({ error: `prompt is over this model's ${model.max_input_tokens}-token input limit` }, 413);
  }

  let reservation: Reservation;
  try {
    reservation = await deps.reserve(userId, chat.model, inputTokens + (chat.max_tokens ?? DEFAULT_MAX_TOKENS));
  } catch (e) {
    if (e instanceof QuotaError) {
      const hint = e.status === 402 ? { upgrade: true } : e.status === 429 ? { spendLimit: true } : {};
      return json({ error: e.message, ...hint }, e.status);
    }
    throw e;
  }

  const upstream = await deps
    .fetch(upstreamRequest(model.provider, model.upstream_model, chat, keys))
    .catch(() => null);
  if (!upstream?.ok || !upstream.body) {
    await upstream?.body?.cancel();
    await deps.settle(reservation.usageId, 0, 0, 0, 0);
    return json({ error: `upstream ${model.provider} request failed (${upstream?.status ?? "network"})` }, 502);
  }

  const encoder = new TextEncoder();
  const send = (c: ReadableStreamDefaultController<Uint8Array>, e: unknown) => {
    try {
      c.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
    } catch {
      /* client went away; keep reading for the usage */
    }
  };
  const drain = new AbortController();
  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  const relay = async (c: ReadableStreamDefaultController<Uint8Array>) => {
    let usage: [number, number, number, number] | undefined;
    let seenChars = 0;
    try {
      const body = upstream.body!.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal: drain.signal });
      for await (const e of parseStream(model.provider, body)) {
        if (e.type === "usage") usage = [e.input, e.output, e.cacheWrite, e.cacheRead];
        else {
          seenChars += e.type === "text" ? e.text.length : JSON.stringify(e.input).length;
          send(c, e);
        }
      }
    } finally {
      finished = true;
      clearTimeout(drainTimer);
      // Without the provider's usage, bill what was seen. A reply cut off by
      // the drain limit with nothing seen is billed the reserved output.
      const seen = Math.ceil(seenChars / 4);
      const unseen = drain.signal.aborted ? (chat.max_tokens ?? DEFAULT_MAX_TOKENS) : 0;
      const [input, output, cacheWrite, cacheRead] =
        usage ?? (seen || unseen ? [inputTokens, seen || unseen, 0, 0] : [0, 0, 0, 0]);
      const remaining = await deps.settle(reservation.usageId, input, output, cacheWrite, cacheRead);
      deps.meter?.(reservation.usageId);
      send(c, { type: "done", input_tokens: input, output_tokens: output, remaining });
      try {
        c.close();
      } catch {
        /* client went away */
      }
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      const done = relay(c);
      deps.waitUntil?.(done.catch((e) => console.error("ai-proxy settle failed", e)));
      return done;
    },
    cancel() {
      if (!finished) drainTimer = setTimeout(() => drain.abort(), deps.drainMs ?? DRAIN_MS);
    },
  });

  const headers: Record<string, string> = {
    ...CORS,
    "content-type": "text/event-stream",
    "x-tiddly-plan": reservation.plan,
  };
  if (reservation.remaining !== null) headers["x-tiddly-quota-remaining"] = String(reservation.remaining);
  return new Response(stream, { status: 200, headers });
};
