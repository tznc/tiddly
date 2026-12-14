import type { AiEvent, AiProvider, TiddlyAiApi } from "./client";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  tools: string[];
  error?: string;
}

export interface AgentChat {
  id: string;
  title: string;
  provider: AiProvider;
  messages: ChatMessage[];
  /** Provider-side conversation id, used to resume the next turn. */
  providerSessionId?: string;
  running: boolean;
  minimized: boolean;
}

export interface NewChat {
  title?: string;
  provider?: AiProvider;
}

interface AgentStoreOptions {
  /** System prompt for each turn of a chat (e.g. wiki layout plus the focused tiddler). */
  systemPrompt?: (chat: AgentChat) => string;
}

/** Short label for a tool call, e.g. "Edit Note.tid". */
export const toolLabel = (event: Extract<AiEvent, { kind: "toolUse" }>) => {
  const input = (event.input ?? {}) as Record<string, unknown>;
  const target = [input.file_path, input.path, input.pattern, input.command].find(
    (value) => typeof value === "string" && value,
  ) as string | undefined;
  return target ? `${event.name} ${target.split("/").pop()}` : event.name;
};

/**
 * Holds every agent chat and runs its turns. It lives outside React so a run keeps
 * going while the Agent tab is hidden; components read it with `useSyncExternalStore`.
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
    addChat: ({ title, provider = "claude" }: NewChat): string => {
      const id = `chat-${nextId++}`;
      chats = [...chats, { id, title: title ?? `Chat ${nextId}`, provider, messages: [], running: false, minimized: false }];
      listeners.forEach((listener) => listener());
      return id;
    },
    closeChat: (id: string) => {
      store.stop(id);
      chats = chats.filter((chat) => chat.id !== id);
      listeners.forEach((listener) => listener());
    },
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
          signal: controller.signal,
          onEvent: (event) => {
            if (event.kind === "textDelta") updateReply(id, (reply) => ({ ...reply, text: reply.text + event.text }));
            if (event.kind === "toolUse") updateReply(id, (reply) => ({ ...reply, tools: [...reply.tools, toolLabel(event)] }));
          },
        });
        update(id, (current) => ({ ...current, providerSessionId: result.providerSessionId ?? current.providerSessionId }));
        updateReply(id, (reply) => ({ ...reply, text: result.text }));
      } catch (error) {
        updateReply(id, (reply) => ({ ...reply, error: error instanceof Error ? error.message : String(error) }));
      } finally {
        controllers.delete(id);
        update(id, (current) => ({ ...current, running: false }));
      }
    },
  };
  return store;
};

export type AgentStore = ReturnType<typeof createAgentStore>;
