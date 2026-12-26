import type { AgentChat, AgentStore } from "./agent-store";
import type { AiProvider } from "./client";
import { readTasks, type BoardWiki } from "./coordinator";
import { HISTORY_LIMIT, readMessage, type TiddlerConstructor, type WikiLike } from "./orchestrator";

/** One system tiddler per chat other than the orchestrator, so it stays out of lists, search and exports. */
export const CHAT_PREFIX = "$:/agents/chats/";

const PROVIDERS: AiProvider[] = ["claude", "codex", "hosted", "anthropic", "openai", "openrouter", "custom"];

const optionalString = (value: unknown) => (typeof value === "string" ? value : undefined);

export const saveChat = (wiki: WikiLike, Tiddler: TiddlerConstructor, chat: AgentChat) => {
  const { kind, title, provider, model, providerSessionId, created } = chat;
  const messages = chat.messages.slice(-HISTORY_LIMIT);
  wiki.addTiddler(
    new Tiddler({
      title: CHAT_PREFIX + chat.id,
      type: "application/json",
      text: JSON.stringify({ kind, title, provider, model, providerSessionId, created, messages }, null, 1),
    }),
  );
};

/** Null for a damaged tiddler: agents and imports can write anything there. */
const readChat = (wiki: WikiLike, tiddler: string) => {
  try {
    const saved = JSON.parse(String(wiki.getTiddler(tiddler)?.fields.text)) as Record<string, unknown>;
    const { kind, title, created, messages } = saved;
    const provider = PROVIDERS.find((entry) => entry === saved.provider);
    if ((kind !== "chat" && kind !== "task") || typeof title !== "string" || !provider || !Array.isArray(messages))
      return null;
    return {
      kind: kind as AgentChat["kind"],
      title,
      provider,
      model: optionalString(saved.model),
      providerSessionId: optionalString(saved.providerSessionId),
      created: Number(created) || 0,
      messages: messages.flatMap(readMessage),
    };
  } catch {
    return null;
  }
};

/**
 * Adds the saved chats the store does not have yet. A task chat comes back only while its card
 * waits for an answer or shows its result; a card that runs again gets a new chat.
 */
export const restoreChats = (store: AgentStore, wiki: BoardWiki) => {
  const titles = wiki.filterTiddlers(`[all[tiddlers]prefix[${CHAT_PREFIX}]]`);
  if (titles.length === 0) return;
  const tasks = readTasks(wiki);
  for (const tiddler of titles) {
    const id = tiddler.slice(CHAT_PREFIX.length);
    if (store.getSnapshot().some((chat) => chat.id === id)) continue;
    const saved = readChat(wiki, tiddler);
    if (!saved) continue;
    const card = tasks.find((task) => task.chatId === id && task.title === saved.title);
    if (saved.kind === "task" && (!card || card.status === "todo" || card.status === "running")) continue;
    store.addChat({ ...saved, id });
  }
};
