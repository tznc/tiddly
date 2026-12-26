import type { AgentChat, AgentStore, ChatMessage, NewChat } from "./agent-store";
import type { AiProvider } from "./client";

export const ORCHESTRATOR_HISTORY_TITLE = "$:/agents/orchestrator/history";
/** Settings value, `claude` or `codex`: the provider the orchestrator runs on. */
export const ORCHESTRATOR_PROVIDER_TITLE = "$:/config/tiddly-ai/orchestrator-provider";
export const AGENT_MEMORY_TAG = "AgentMemory";
export const AGENT_TASK_TAG = "$:/tags/AgentTask";
/** The newest messages kept in the saved transcript; the provider session keeps the rest. */
export const HISTORY_LIMIT = 200;

export interface WikiLike {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  addTiddler(tiddler: unknown): void;
}

export type TiddlerConstructor = new (...parts: Record<string, unknown>[]) => unknown;

export interface OrchestratorHistory {
  provider: AiProvider;
  providerSessionId?: string;
  messages: ChatMessage[];
}

export const MEMORY_INSTRUCTIONS =
  `The wiki is your long-term memory. Before acting, read tiddlers tagged ${AGENT_MEMORY_TAG} that look relevant. ` +
  `When you learn something worth keeping (user preferences, decisions, project facts), write or update a tiddler ` +
  `tagged ${AGENT_MEMORY_TAG} with a clear title.`;

export const orchestratorPrompt = () =>
  [
    "You are the orchestrator: the persistent agent the user talks to about this wiki.",
    MEMORY_INSTRUCTIONS,
    "You live in the user's agent dock. When the user wants a separate conversation, or work they should follow " +
      "on its own, call the open_chat tool with a short title and the first message; Tiddly opens that chat in " +
      "the dock and starts it. Do not tell the user to open chats themselves.",
    "Delegate work that can run on its own to subagents by creating task cards. A task card is a file " +
      "tiddlers/<Task title>.tid with these header lines, a blank line, then a self-contained brief:",
    `title: <Task title>\ntags: ${AGENT_TASK_TAG}\nagent-status: todo\nagent-provider: claude`,
    "Use agent-provider: codex to run a task with Codex. Tiddly starts a subagent for each todo card and " +
      "tells you when it finishes, with its result. Track progress on the board; do not do delegated work yourself.",
  ].join("\n\n");

/** Agents edit `.tid` files directly, so a saved message can be anything. */
export const readMessage = (value: unknown): ChatMessage[] => {
  const { role, text, tools, error } = (value ?? {}) as Record<string, unknown>;
  if ((role !== "user" && role !== "assistant") || typeof text !== "string") return [];
  const labels = Array.isArray(tools) ? tools.filter((tool): tool is string => typeof tool === "string") : [];
  return [{ role, text, tools: labels, ...(typeof error === "string" ? { error } : {}) }];
};

export const loadOrchestrator = (wiki: WikiLike): OrchestratorHistory | null => {
  const text = wiki.getTiddler(ORCHESTRATOR_HISTORY_TITLE)?.fields.text;
  if (typeof text !== "string") return null;
  try {
    const parsed = JSON.parse(text) as Partial<OrchestratorHistory>;
    if (!Array.isArray(parsed.messages)) return null;
    return {
      provider: parsed.provider === "codex" ? "codex" : "claude",
      providerSessionId: typeof parsed.providerSessionId === "string" ? parsed.providerSessionId : undefined,
      messages: parsed.messages.flatMap(readMessage),
    };
  } catch {
    return null;
  }
};

export const saveOrchestrator = (wiki: WikiLike, Tiddler: TiddlerConstructor, chat: AgentChat) => {
  const history: OrchestratorHistory = {
    provider: chat.provider,
    providerSessionId: chat.providerSessionId,
    messages: chat.messages.slice(-HISTORY_LIMIT),
  };
  wiki.addTiddler(
    new Tiddler({
      title: ORCHESTRATOR_HISTORY_TITLE,
      type: "application/json",
      text: JSON.stringify(history, null, 1),
    }),
  );
};

export const readOrchestratorProvider = (wiki: WikiLike): AiProvider =>
  String(wiki.getTiddler(ORCHESTRATOR_PROVIDER_TITLE)?.fields.text ?? "").trim() === "codex" ? "codex" : "claude";

/** The orchestrator as configured in Settings, with its saved transcript. A session only resumes on its own provider. */
export const orchestratorChat = (wiki: WikiLike): NewChat => {
  const provider = readOrchestratorProvider(wiki);
  const history = loadOrchestrator(wiki);
  const base: NewChat = { kind: "orchestrator", title: "Orchestrator", provider };
  if (!history) return base;
  return {
    ...base,
    messages: history.messages,
    providerSessionId: history.provider === provider ? history.providerSessionId : undefined,
  };
};

/** Moves the orchestrator to the provider chosen in Settings. A running turn is stopped and stays in the transcript. */
export const followProvider = (store: AgentStore, wiki: WikiLike) => {
  const chat = store.getSnapshot()[0];
  const provider = readOrchestratorProvider(wiki);
  if (!chat || chat.provider === provider) return;
  if (chat.running) store.setProvider(chat.id, provider);
  else store.addChat(orchestratorChat(wiki));
};
