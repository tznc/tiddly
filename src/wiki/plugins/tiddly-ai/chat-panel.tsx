import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { cn } from "../lib/utils";
import type { AiEvent, AiProviderStatus, TiddlyAiApi } from "./client";

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  tools: string[];
  error?: string;
}

const WIKI_SYSTEM_PROMPT =
  "You are working inside a TiddlyWiki folder. Each tiddler is a .tid file in tiddlers/ " +
  "(a `$:/` title prefix is written as `$__` in the file name). Edit .tid files directly when asked to change tiddlers.";

const systemPromptFor = (focusedTitle: string | null) =>
  focusedTitle ? `${WIKI_SYSTEM_PROMPT}\nThe user is viewing the tiddler "${focusedTitle}".` : WIKI_SYSTEM_PROMPT;

/** Short label for a tool call, e.g. "Edit Note.tid". */
const toolLabel = (event: Extract<AiEvent, { kind: "toolUse" }>) => {
  const input = (event.input ?? {}) as Record<string, unknown>;
  const target = [input.file_path, input.path, input.pattern].find((value) => typeof value === "string") as
    | string
    | undefined;
  return target ? `${event.name} ${target.split("/").pop()}` : event.name;
};

interface AiChatPanelProps {
  api: TiddlyAiApi;
  focusedTitle: string | null;
}

/** Inspector tab: a streaming chat with the user's Claude Code, run in the wiki folder. */
export function AiChatPanel({ api, focusedTitle }: AiChatPanelProps): ReactElement {
  const [status, setStatus] = useState<AiProviderStatus | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [running, setRunning] = useState(false);
  const sessionId = useRef<string | undefined>(undefined);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.status().then(
      (next) => !cancelled && setStatus(next),
      (error: unknown) => !cancelled && setStatus({ available: false, version: null, error: String(error) }),
    );
    return () => {
      cancelled = true;
      abort.current?.abort();
    };
  }, [api]);

  // "New chat" can clear the list while a run is still settling; then there is no reply to update.
  const updateReply = (update: (reply: ChatMessage) => ChatMessage) =>
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      return last?.role === "assistant" ? [...prev.slice(0, -1), update(last)] : prev;
    });

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const prompt = draft.trim();
    if (!prompt || running) return;
    setDraft("");
    setRunning(true);
    setMessages((prev) => [
      ...prev,
      { role: "user", text: prompt, tools: [] },
      { role: "assistant", text: "", tools: [] },
    ]);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const result = await api.run({
        prompt,
        resumeSessionId: sessionId.current,
        systemPrompt: systemPromptFor(focusedTitle),
        signal: controller.signal,
        onEvent: (aiEvent) => {
          if (aiEvent.kind === "textDelta") updateReply((reply) => ({ ...reply, text: reply.text + aiEvent.text }));
          if (aiEvent.kind === "toolUse") updateReply((reply) => ({ ...reply, tools: [...reply.tools, toolLabel(aiEvent)] }));
        },
      });
      sessionId.current = result.providerSessionId ?? sessionId.current;
      updateReply((reply) => ({ ...reply, text: result.text }));
    } catch (error) {
      updateReply((reply) => ({ ...reply, error: error instanceof Error ? error.message : String(error) }));
    } finally {
      abort.current = null;
      setRunning(false);
    }
  };

  const newChat = () => {
    abort.current?.abort();
    sessionId.current = undefined;
    setMessages([]);
  };

  const unavailable = status !== null && !status.available;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-2 py-1.5 text-xs text-muted-foreground">
        <span className="truncate">{status?.version ?? (status ? "Claude Code" : "Checking Claude Code…")}</span>
        <Button className="px-2 py-1 text-xs" onClick={newChat} type="button" variant="ghost">
          New chat
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-[12.5px] leading-[1.5]">
        {unavailable && (
          <div className="text-muted-foreground">
            Install Claude Code and run <code>claude</code> once to log in. Tiddly uses your existing subscription.
            {status?.error && <div className="mt-1 text-destructive">{status.error}</div>}
          </div>
        )}
        {messages.map((message, index) => (
          <div
            className={cn("whitespace-pre-wrap", message.role === "user" && "rounded-md bg-muted px-2 py-1.5")}
            key={index}
          >
            {message.tools.map((tool, toolIndex) => (
              <div className="font-mono text-[11px] text-muted-foreground" key={toolIndex}>
                {tool}
              </div>
            ))}
            {message.text}
            {message.error && <div className="text-destructive">{message.error}</div>}
            {message.role === "assistant" && running && index === messages.length - 1 && !message.text && "…"}
          </div>
        ))}
      </div>
      <form className="flex shrink-0 gap-1 border-t border-border p-2" onSubmit={(event) => void send(event)}>
        <Input
          className="h-8 text-xs"
          disabled={unavailable}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Ask Claude about your wiki…"
          value={draft}
        />
        {running ? (
          <Button className="px-2 py-1 text-xs" onClick={() => abort.current?.abort()} type="button">
            Stop
          </Button>
        ) : (
          <Button className="px-2 py-1 text-xs" disabled={unavailable || !draft.trim()} type="submit">
            Send
          </Button>
        )}
      </form>
    </div>
  );
}
