import type { AiEvent, AiProvider, TiddlyAiApi } from "./client";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  tools: string[];
  error?: string;
}

/** `orchestrator` is the pinned, persistent chat; `task` chats run one board card. */
export type AgentChatKind = "orchestrator" | "chat" | "task";

export interface AgentChat {
  id: string;
  kind: AgentChatKind;
  title: string;
  provider: AiProvider;
  messages: ChatMessage[];
  /** Provider-side conversation id, used to resume the next turn. */
  providerSessionId?: string;
  running: boolean;
  /** Shown as a window in the dock. */
  open: boolean;
  /** Window collapsed to its header. */
  minimized: boolean;
}

export interface NewChat {
  title?: string;
  provider?: AiProvider;
  kind?: AgentChatKind;
  /** Restored history, e.g. the orchestrator's saved transcript. */
  messages?: ChatMessage[];
  providerSessionId?: string;
}

interface AgentStoreOptions {
  /** System prompt for each turn of a chat (e.g. wiki layout plus the focused tiddler). */
  systemPrompt?: (chat: AgentChat) => string;
  /** Called after every turn settles, with the chat's final state (e.g. to persist it). */
  onTurnComplete?: (chat: AgentChat) => void;
}

/** Short label for a tool call, e.g. "Edit Note.tid". */
export const toolLabel = (event: Extract<AiEvent, { kind: "toolUse" }>) => {
  const input = (event.input ?? {}) as Record<string, unknown>;
  const target = [input.file_path, input.path, input.pattern, input.command].find(
    (value) => typeof value === "string" && value,
  ) as string | undefined;
  return target ? `${event.name} ${target.split("/").pop()}` : event.name;
};

/** Claude names MCP tools `mcp__<server>__<tool>`; Codex reports the bare tool name. */
const OPEN_CHAT_TOOL = /^(mcp__tiddly__)?open_chat$/;

/** The chat an `open_chat` call asks for, or null for any other tool or a call without a title. */
export const openChatRequest = (event: Extract<AiEvent, { kind: "toolUse" }>): { title: string; prompt: string; provider?: AiProvider } | null => {
  if (!OPEN_CHAT_TOOL.test(event.name)) return null;
  const input = (event.input ?? {}) as Record<string, unknown>;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) return null;
  const provider = input.provider === "claude" || input.provider === "codex" ? input.provider : undefined;
  return { title, prompt: typeof input.prompt === "string" ? input.prompt : "", provider };
};

/**
 * Holds every agent chat and runs its turns. It lives outside React so a run keeps
 * going while its window is closed; components read it with `useSyncExternalStore`.
 */
export const createAgentStore = (api: TiddlyAiApi, options: AgentStoreOptions = {}) => {
  let chats: AgentChat[] = [];
  let nextId = 0;
  const listeners = new Set<() => void>();
  const controllers = new Map<string, AbortController>();

  const update = (id: string, change: (chat: AgentChat) => AgentChat) => {
    chats = chats.map((chat) => (chat.id === id ? change(chat) : chat));
    listeners.forEach((listener) => listener());
  };
  const updateReply = (id: string, change: (reply: ChatMessage) => ChatMessage) =>
    update(id, (chat) => {
      const last = chat.messages[chat.messages.length - 1];
      return last?.role === "assistant" ? { ...chat, messages: [...chat.messages.slice(0, -1), change(last)] } : chat;
    });
  const find = (id: string) => chats.find((chat) => chat.id === id);

  const store = {
    getSnapshot: () => chats,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    addChat: ({ title, provider = "claude", kind = "chat", messages = [], providerSessionId }: NewChat): string => {
      const id = kind === "orchestrator" ? "orchestrator" : `chat-${nextId++}`;
      const previous = find(id);
      const chat: AgentChat = {
        id,
        kind,
        title: title ?? `Chat ${nextId}`,
        provider,
        messages,
        providerSessionId,
        running: false,
        open: previous?.open ?? kind === "chat",
        minimized: previous?.minimized ?? false,
      };
      chats = kind === "orchestrator" ? [chat, ...chats.filter((entry) => entry.id !== id)] : [...chats, chat];
      listeners.forEach((listener) => listener());
      return id;
    },
    deleteChat: (id: string) => {
      if (find(id)?.kind === "orchestrator") return;
      store.stop(id);
      chats = chats.filter((chat) => chat.id !== id);
      listeners.forEach((listener) => listener());
    },
    /** Puts chat `id` where `targetId` is now. The orchestrator stays first and cannot be moved. */
    moveChat: (id: string, targetId: string) => {
      const target = chats.findIndex((chat) => chat.id === targetId);
      const moving = find(id);
      if (!moving || target < 0 || id === targetId || moving.kind === "orchestrator" || chats[target].kind === "orchestrator") return;
      const rest = chats.filter((chat) => chat.id !== id);
      chats = [...rest.slice(0, target), moving, ...rest.slice(target)];
      listeners.forEach((listener) => listener());
    },
    setOpen: (id: string, open: boolean) => update(id, (chat) => ({ ...chat, open, minimized: open ? false : chat.minimized })),
    setMinimized: (id: string, minimized: boolean) => update(id, (chat) => ({ ...chat, minimized })),
    /** Sessions belong to one provider, so switching starts a new conversation. */
    setProvider: (id: string, provider: AiProvider) => {
      store.stop(id);
      update(id, (chat) => ({ ...chat, provider, messages: [], providerSessionId: undefined }));
    },
    clear: (id: string) => {
      store.stop(id);
      update(id, (chat) => ({ ...chat, messages: [], providerSessionId: undefined }));
    },
    stop: (id: string) => controllers.get(id)?.abort(),
    send: async (id: string, prompt: string): Promise<void> => {
      const chat = find(id);
      if (!chat || chat.running || !prompt.trim()) return;
      const controller = new AbortController();
      controllers.set(id, controller);
      update(id, (current) => ({
        ...current,
        running: true,
        messages: [...current.messages, { role: "user", text: prompt, tools: [] }, { role: "assistant", text: "", tools: [] }],
      }));
      try {
        const result = await api.run({
          prompt,
          provider: chat.provider,
          resumeSessionId: chat.providerSessionId,
          systemPrompt: options.systemPrompt?.(chat),
          chatTools: chat.kind === "orchestrator",
          signal: controller.signal,
          onEvent: (event) => {
            if (event.kind === "textDelta") updateReply(id, (reply) => ({ ...reply, text: reply.text + event.text }));
            if (event.kind !== "toolUse") return;
            const opening = chat.kind === "orchestrator" ? openChatRequest(event) : null;
            updateReply(id, (reply) => ({ ...reply, tools: [...reply.tools, opening ? `Opened chat ${opening.title}` : toolLabel(event)] }));
            if (!opening) return;
            const opened = store.addChat({ title: opening.title, provider: opening.provider ?? chat.provider });
            if (opening.prompt.trim()) void store.send(opened, opening.prompt);
          },
        });
        update(id, (current) => ({ ...current, providerSessionId: result.providerSessionId ?? current.providerSessionId }));
        updateReply(id, (reply) => ({ ...reply, text: result.text }));
      } catch (error) {
        updateReply(id, (reply) => ({ ...reply, error: error instanceof Error ? error.message : String(error) }));
      } finally {
        controllers.delete(id);
        update(id, (current) => ({ ...current, running: false }));
        const settled = find(id);
        if (settled) options.onTurnComplete?.(settled);
      }
    },
  };
  return store;
};

export type AgentStore = ReturnType<typeof createAgentStore>;
