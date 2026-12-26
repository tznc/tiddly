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
  /** Model id; required by the hosted and own-key providers, optional for the CLIs. */
  model?: string;
  /** The last hosted turn was refused for the plan (paid model or budget used up). */
  upgradeRequired?: boolean;
  messages: ChatMessage[];
  /** Provider-side conversation id, used to resume the next turn. */
  providerSessionId?: string;
  running: boolean;
  /** Shown as a window in the dock. */
  open: boolean;
  /** Window collapsed to its header. */
  minimized: boolean;
  /** Messages from other chats are held until the user presses Continue. */
  paused?: boolean;
}

export interface NewChat {
  title?: string;
  provider?: AiProvider;
  model?: string;
  kind?: AgentChatKind;
  /** Restored history, e.g. the orchestrator's saved transcript. */
  messages?: ChatMessage[];
  providerSessionId?: string;
}

/** Messages chats may send each other after the user's last message, so they cannot answer each other forever. */
export const RELAY_LIMIT = 10;

interface AgentStoreOptions {
  /** System prompt for each turn of a chat (e.g. wiki layout plus the focused tiddler). */
  systemPrompt?: (chat: AgentChat) => string;
  /** Called after every turn settles, with the chat's final state; `cancelled` when it was stopped. */
  onTurnComplete?: (chat: AgentChat, cancelled: boolean) => void;
  /** Called when a chat's transcript changes: a turn starts or settles, it is cleared or its provider changes. */
  onHistoryChange?: (chat: AgentChat) => void;
  /** Called for each call to one of Tiddly's chat tools, by its bare name, e.g. to write the board. */
  onToolUse?: (chat: AgentChat, name: TiddlyTool, input: Record<string, unknown>) => void;
}

export const TIDDLY_TOOLS = ["open_chat", "send_message", "add_task", "update_task"] as const;
export type TiddlyTool = (typeof TIDDLY_TOOLS)[number];

/** The bare name of a Tiddly tool call: Claude reports `mcp__tiddly__<tool>`, Codex the bare name. */
export const tiddlyTool = (event: Extract<AiEvent, { kind: "toolUse" }>): TiddlyTool | null => {
  const name = event.name.replace(/^mcp__tiddly__/, "");
  return TIDDLY_TOOLS.find((tool) => tool === name) ?? null;
};

const inputText = (input: Record<string, unknown>, key: string) =>
  typeof input[key] === "string" ? (input[key] as string).trim() : "";

/** Label for a board tool call, e.g. "Added card Shortlist". */
const boardToolLabel = (name: "add_task" | "update_task", input: Record<string, unknown>) =>
  name === "add_task"
    ? `Added card ${inputText(input, "title")}`
    : `Moved ${inputText(input, "title")} to ${inputText(input, "status")}`;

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
export const openChatRequest = (
  event: Extract<AiEvent, { kind: "toolUse" }>,
): { title: string; prompt: string; provider?: AiProvider } | null => {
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
  /** Messages waiting for a busy chat's turn to end. */
  const inboxes = new Map<string, string[]>();
  /** Messages from chat to chat since the user's last message or Continue. */
  let relays = 0;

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
  const historyChanged = (id: string) => {
    const chat = find(id);
    if (chat) options.onHistoryChange?.(chat);
  };
  const recipient = (from: AgentChat, to: string) => {
    const name = to.trim().toLowerCase();
    return chats.find(
      (chat) =>
        chat.id !== from.id &&
        (chat.title.toLowerCase() === name || (chat.kind === "orchestrator" && name === "orchestrator")),
    );
  };
  const flushInbox = (id: string) => {
    const queued = inboxes.get(id);
    const chat = find(id);
    if (!queued?.length || chat?.running || chat?.paused) return;
    inboxes.delete(id);
    void store.send(id, queued.join("\n\n"));
  };
  /** Queues another chat's message. Past the limit the recipient pauses and shows its window, for Continue. */
  const post = (id: string, message: string) => {
    inboxes.set(id, [...(inboxes.get(id) ?? []), message]);
    if (++relays > RELAY_LIMIT) update(id, (chat) => ({ ...chat, paused: true, open: true, minimized: false }));
    flushInbox(id);
  };
  /** Delivers a message as a turn in the recipient, after any turn it is running. Returns the recipient's title. */
  const deliver = (from: AgentChat, to: string, message: string): string | null => {
    const target = recipient(from, to);
    if (!target || !message.trim()) return null;
    post(target.id, `Message from "${from.title}": ${message}`);
    return target.title;
  };

  const store = {
    getSnapshot: () => chats,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    addChat: ({
      title,
      provider = "claude",
      model,
      kind = "chat",
      messages = [],
      providerSessionId,
    }: NewChat): string => {
      const id = kind === "orchestrator" ? "orchestrator" : `chat-${nextId++}`;
      const previous = find(id);
      const chat: AgentChat = {
        id,
        kind,
        title: title ?? `Chat ${nextId}`,
        provider,
        ...(model ? { model } : {}),
        messages,
        providerSessionId,
        running: false,
        open: previous?.open ?? kind === "chat",
        minimized: previous?.minimized ?? false,
        paused: previous?.paused,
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
      if (
        !moving ||
        target < 0 ||
        id === targetId ||
        moving.kind === "orchestrator" ||
        chats[target].kind === "orchestrator"
      )
        return;
      const rest = chats.filter((chat) => chat.id !== id);
      chats = [...rest.slice(0, target), moving, ...rest.slice(target)];
      listeners.forEach((listener) => listener());
    },
    setOpen: (id: string, open: boolean) =>
      update(id, (chat) => ({ ...chat, open, minimized: open ? false : chat.minimized })),
    setMinimized: (id: string, minimized: boolean) => update(id, (chat) => ({ ...chat, minimized })),
    /** Sessions belong to one provider, so switching starts a new conversation. */
    setProvider: (id: string, provider: AiProvider, model?: string) => {
      store.stop(id);
      update(id, (chat) => ({
        ...chat,
        provider,
        model,
        upgradeRequired: false,
        providerSessionId: undefined,
      }));
      historyChanged(id);
    },
    /** The next turn uses `model`; the conversation continues. */
    setModel: (id: string, model: string) => update(id, (chat) => ({ ...chat, model, upgradeRequired: false })),
    clear: (id: string) => {
      store.stop(id);
      update(id, (chat) => ({ ...chat, messages: [], providerSessionId: undefined }));
      historyChanged(id);
    },
    /** Cancels the chat's turn and drops the messages queued for it, so they do not start a new one. */
    stop: (id: string) => {
      inboxes.delete(id);
      controllers.get(id)?.abort();
      if (find(id)?.paused) update(id, (chat) => ({ ...chat, paused: false }));
    },
    /** Continue: delivers what a paused chat holds and starts a new count. */
    resume: (id: string) => {
      relays = 0;
      update(id, (chat) => ({ ...chat, paused: false }));
      flushInbox(id);
    },
    /** A message the user wrote or chose, which starts a new count. Paused chats stay paused. */
    sendFromUser: (id: string, prompt: string) => {
      relays = 0;
      return store.send(id, prompt);
    },
    send: async (id: string, prompt: string): Promise<void> => {
      const chat = find(id);
      if (!chat || chat.running || !prompt.trim()) return;
      const controller = new AbortController();
      controllers.set(id, controller);
      update(id, (current) => ({
        ...current,
        running: true,
        messages: [
          ...current.messages,
          { role: "user", text: prompt, tools: [] },
          { role: "assistant", text: "", tools: [] },
        ],
      }));
      historyChanged(id);
      try {
        const result = await api.run({
          prompt,
          provider: chat.provider,
          model: chat.model,
          resumeSessionId: chat.providerSessionId,
          systemPrompt: options.systemPrompt?.(chat),
          chatTools: true,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.kind === "textDelta") updateReply(id, (reply) => ({ ...reply, text: reply.text + event.text }));
            if (event.kind === "quota" && event.upgradeRequired)
              update(id, (current) => ({ ...current, upgradeRequired: true }));
            if (event.kind !== "toolUse") return;
            const tool = tiddlyTool(event);
            const input = (event.input ?? {}) as Record<string, unknown>;
            let label = toolLabel(event);
            if (tool === "open_chat" && chat.kind === "orchestrator") {
              const opening = openChatRequest(event);
              if (opening) {
                label = `Opened chat ${opening.title}`;
                const opened = store.addChat({ title: opening.title, provider: opening.provider ?? chat.provider });
                if (opening.prompt.trim()) post(opened, opening.prompt);
              }
            }
            if (tool === "send_message") {
              const to = inputText(input, "to");
              const delivered = deliver(find(id) ?? chat, to, inputText(input, "message"));
              label = delivered ? `Message to ${delivered}` : `Message to ${to} (no such chat)`;
            }
            if (tool === "add_task" || tool === "update_task") label = boardToolLabel(tool, input);
            updateReply(id, (reply) => ({ ...reply, tools: [...reply.tools, label] }));
            if (tool) options.onToolUse?.(find(id) ?? chat, tool, input);
          },
        });
        update(id, (current) => ({
          ...current,
          upgradeRequired: false,
          providerSessionId: result.providerSessionId ?? current.providerSessionId,
        }));
        updateReply(id, (reply) => ({ ...reply, text: result.text }));
      } catch (error) {
        updateReply(id, (reply) => ({ ...reply, error: error instanceof Error ? error.message : String(error) }));
      } finally {
        controllers.delete(id);
        update(id, (current) => ({ ...current, running: false }));
        historyChanged(id);
        const settled = find(id);
        if (settled) options.onTurnComplete?.(settled, controller.signal.aborted);
        flushInbox(id);
      }
    },
  };
  return store;
};

export type AgentStore = ReturnType<typeof createAgentStore>;
