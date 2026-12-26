import { parseTwList, stringifyTwList } from "../shared-tags";
import type { AgentChat, AgentStore, NewChat, TiddlyTool } from "./agent-store";
import type { AiProvider } from "./client";
import { parseOptionsBlock } from "./options";
import { AGENT_TASK_TAG, type TiddlerConstructor, type WikiLike } from "./orchestrator";

export const TASK_STATUSES = ["todo", "running", "needs-input", "done", "failed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["urgent", "high", "medium", "low"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export interface TaskCard {
  title: string;
  priority: TaskPriority | null;
  labels: string[];
  /** `YYYY-MM-DD`, or empty. */
  due: string;
  status: TaskStatus;
  provider: AiProvider;
  brief: string;
  result: string;
  /** Id of the task chat running this card. */
  chatId: string;
  /** Title of the chat that owns the card and works it itself; empty for subagent cards. */
  owner: string;
  /** Titles of cards that must be done before this one starts. */
  needs: string[];
  /** Epoch ms when the running card's lease lapses; 0 when it has none. */
  lease: number;
}

export interface CardReply {
  title: string;
  author: string;
  text: string;
  created: number;
}

export interface BoardWiki extends WikiLike {
  filterTiddlers(filter: string): string[];
  addEventListener?(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  removeEventListener?(type: "change", listener: (changes: Record<string, unknown>) => void): void;
}

const TASK_FILTER = `[all[tiddlers]tag[${AGENT_TASK_TAG}]!has[draft.of]]`;

/** How long a running card stays claimed without a renewal. */
export const LEASE_MS = 5 * 60_000;
export const REPLY_TAG = "$:/tags/AgentReply";
const REPLY_FILTER = `[all[tiddlers]tag[${REPLY_TAG}]]`;

export const subagentPrompt = (title: string) =>
  `You are a subagent working on the task card "${title}". Do only that task. Do not create task cards. ` +
  "Your final reply is recorded on the card as its result, so end with a short summary of what you did or found.";

/** A reply for people: its options block becomes one `Question (A / B)` line per question. */
const readable = (reply: string) => {
  const { text, questions } = parseOptionsBlock(reply);
  const lines = questions.map(({ question, options }) =>
    options.length ? `${question} (${options.map((option) => option.label).join(" / ")})` : question,
  );
  return [text, ...lines].filter(Boolean).join("\n");
};

/** The reply saved on a waiting card, or "" for none. It is JSON: a `.tid` field cannot hold a line break. */
const savedReply = (field: unknown): string => {
  try {
    const reply: unknown = JSON.parse(String(field));
    return typeof reply === "string" ? reply : "";
  } catch {
    return "";
  }
};

/** Field set to `yes` on a card that is hidden from the board. */
export const ARCHIVED_FIELD = "agent-archived";

export const readTasks = (wiki: BoardWiki): TaskCard[] =>
  wiki
    .filterTiddlers(TASK_FILTER)
    .filter((title) => wiki.getTiddler(title)?.fields[ARCHIVED_FIELD] !== "yes")
    .map((title) => {
      const fields = wiki.getTiddler(title)?.fields ?? {};
      // A status the board does not know waits for the user: it must never start a run.
      const status = String(fields["agent-status"] ?? "todo") as TaskStatus;
      return {
        title,
        priority: TASK_PRIORITIES.find((priority) => priority === fields["agent-priority"]) ?? null,
        labels: parseTwList(fields["agent-labels"]),
        due: String(fields["agent-due"] ?? ""),
        status: TASK_STATUSES.includes(status) ? status : "needs-input",
        provider: fields["agent-provider"] === "codex" ? "codex" : "claude",
        brief: String(fields.text ?? ""),
        result: String(fields["agent-result"] ?? ""),
        chatId: String(fields["agent-chat"] ?? ""),
        owner: String(fields["agent-owner"] ?? ""),
        needs: parseTwList(fields["agent-needs"]),
        lease: Number(fields["agent-lease"] ?? 0) || 0,
      };
    });

/** True for a title the "Add task" form must not write: a system title, or a note that is not a card. */
export const titleTaken = (wiki: BoardWiki, title: string) => {
  const fields = wiki.getTiddler(title)?.fields;
  return title.startsWith("$:/") || (Boolean(fields) && !parseTwList(fields?.tags).includes(AGENT_TASK_TAG));
};

/** Task runs that may be live at once; the other cards wait in Todo. */
const MAX_RUNS = 3;

/**
 * Cards the user or a chat asked to run since this page loaded, with what was asked. Only in memory: a note can
 * set any field, so an imported, synced or older card must never carry its own permission.
 */
const asked = new WeakMap<BoardWiki, Map<string, string>>();
const runKey = (task: TaskCard) => JSON.stringify([task.provider, task.brief]);

/** Lets the coordinator start the card as it is now, once. */
export const allowRun = (wiki: BoardWiki, title: string) => {
  const task = readTasks(wiki).find((entry) => entry.title === title);
  if (!task) return;
  const runs = asked.get(wiki) ?? new Map<string, string>();
  asked.set(wiki, runs.set(title, runKey(task)));
};

export const mayRun = (wiki: BoardWiki, task: TaskCard) => asked.get(wiki)?.get(task.title) === runKey(task);

/** The cards `task` needs that are not done yet, including ones missing from the board. */
export const blockedBy = (task: TaskCard, tasks: TaskCard[]): string[] =>
  task.needs.filter((need) => tasks.find((entry) => entry.title === need)?.status !== "done");

/** Adds a message to a card's thread, as a system tiddler so it stays out of the story and the inbox. */
export const addReply = (
  wiki: BoardWiki,
  Tiddler: TiddlerConstructor,
  { card, author, text, at = new Date() }: { card: string; author: string; text: string; at?: Date },
) => {
  const base = `$:/agents/replies/${card}/${at.toISOString()}`;
  let title = base;
  for (let n = 1; wiki.getTiddler(title); n++) title = `${base}-${n}`;
  wiki.addTiddler(
    new Tiddler({
      title,
      tags: REPLY_TAG,
      "agent-reply-to": card,
      "agent-author": author,
      text,
      created: at,
      modified: at,
    }),
  );
  return title;
};

const timeOf = (value: unknown) => (value instanceof Date ? value.getTime() : Number(value) || 0);

export const readReplies = (wiki: BoardWiki, card: string): CardReply[] =>
  wiki
    .filterTiddlers(REPLY_FILTER)
    .map((title) => wiki.getTiddler(title)?.fields ?? {})
    .filter((fields) => fields["agent-reply-to"] === card)
    .map((fields) => ({
      title: String(fields.title),
      author: String(fields["agent-author"] ?? ""),
      text: String(fields.text ?? ""),
      created: timeOf(fields.created),
    }))
    .sort((a, b) => a.created - b.created);

export const setTaskFields = (
  wiki: BoardWiki,
  Tiddler: TiddlerConstructor,
  title: string,
  fields: Record<string, unknown>,
) => {
  const current = wiki.getTiddler(title);
  wiki.addTiddler(
    new Tiddler(current?.fields ?? { title, tags: AGENT_TASK_TAG }, fields, {
      modified: new Date(),
    }),
  );
};

interface CoordinatorOptions {
  wiki: BoardWiki;
  Tiddler: TiddlerConstructor;
  store: AgentStore;
  now?: () => number;
}

/**
 * Runs the board: each `todo` card that `allowRun` let through gets a task chat, and each finished task updates its
 * card and is reported to the orchestrator. Call `tick` when tiddlers change and
 * `handleTurnComplete` from the store's `onTurnComplete`.
 */
export const createCoordinator = ({ wiki, Tiddler, store, now = Date.now }: CoordinatorOptions) => {
  const notices: string[] = [];
  const lease = () => String(now() + LEASE_MS);
  /** The card a task chat works: the one that names it, preferring the chat's title so a renamed card keeps it. */
  const cardOf = (chat: AgentChat, tasks = readTasks(wiki)) =>
    tasks.find(
      (task) =>
        task.chatId === chat.id &&
        (task.title === chat.title || wiki.getTiddler(chat.title)?.fields["agent-chat"] !== chat.id),
    );
  const liveChat = (task: TaskCard) =>
    store.getSnapshot().some((chat) => chat.kind === "task" && chat.running && Boolean(cardOf(chat, [task])));
  /** Chats whose current turn is a card's run, and runs stopped because their card left Running. */
  const cardRuns = new Map<string, AgentChat>();
  const stopped = new Set<string>();

  const orchestrator = () => store.getSnapshot().find((chat) => chat.kind === "orchestrator");
  const flush = () => {
    const target = orchestrator();
    if (!target || target.running || notices.length === 0) return;
    void store.send(target.id, notices.splice(0).join("\n\n"));
  };

  /** A new task chat that the card names. */
  const claim = (task: TaskCard, restored: Pick<NewChat, "messages" | "context"> = {}) => {
    const chatId = store.addChat({ kind: "task", title: task.title, provider: task.provider, ...restored });
    // Chat ids start over on each load: an older card must not keep the one this run takes.
    for (const title of wiki.filterTiddlers(TASK_FILTER)) {
      if (wiki.getTiddler(title)?.fields["agent-chat"] === chatId)
        setTaskFields(wiki, Tiddler, title, { "agent-chat": "" });
    }
    setTaskFields(wiki, Tiddler, task.title, { "agent-chat": chatId });
    return chatId;
  };

  const start = (task: TaskCard) => {
    asked.get(wiki)?.delete(task.title);
    const chatId = claim(task);
    setTaskFields(wiki, Tiddler, task.title, {
      "agent-status": "running",
      "agent-result": "",
      "agent-question": "",
      "agent-lease": lease(),
    });
    void store.send(chatId, task.brief || task.title);
  };

  /**
   * Shows the chat that can take the answer to a waiting card: its owner, its task chat, or, when that one is gone,
   * a new task chat that asks the saved question again. False when there is none.
   */
  const answer = (title: string) => {
    const task = readTasks(wiki).find((entry) => entry.title === title);
    if (task?.status !== "needs-input") return false;
    const chats = store.getSnapshot();
    let id = task.owner
      ? chats.find((chat) => chat.kind !== "task" && chat.title === task.owner)?.id
      : chats.find((chat) => chat.kind === "task" && cardOf(chat, [task]))?.id;
    const question = savedReply(wiki.getTiddler(title)?.fields["agent-question"]) || task.result;
    if (!id && !task.owner && question) {
      const brief = task.brief || title;
      id = claim(task, {
        messages: [
          { role: "user", text: brief, tools: [] },
          { role: "assistant", text: question, tools: [] },
        ],
        context: `An earlier session of this task stopped to ask the user.\nThe task: ${brief}\nYour reply then: ${question}\nThe user's answer:`,
      });
    }
    if (id) store.focus(id);
    return Boolean(id);
  };

  /**
   * Stops runs whose card was moved, archived or trashed, starts ready subagent cards that were asked for, up to
   * `MAX_RUNS` at once, and fails running ones whose lease lapsed with no live chat: only Retry runs those again.
   */
  const tick = () => {
    for (const [id, chat] of cardRuns) {
      if (cardOf(chat)?.status === "running") continue;
      cardRuns.delete(id);
      stopped.add(id);
      store.stop(id);
    }
    const tasks = readTasks(wiki);
    for (const task of tasks) {
      if (task.owner) continue;
      const lapsed = task.status === "running" && task.lease < now() && !liveChat(task);
      const ready = task.status === "todo" && mayRun(wiki, task) && blockedBy(task, tasks).length === 0;
      if (ready && cardRuns.size < MAX_RUNS) start(task);
      if (lapsed) {
        setTaskFields(wiki, Tiddler, task.title, {
          "agent-status": "failed",
          "agent-result": "The run was interrupted",
          "agent-lease": "",
        });
      }
    }
  };

  /** Extends the lease of every card whose chat is still running. Call it well within `LEASE_MS`. */
  const renew = () => {
    for (const task of readTasks(wiki)) {
      if (task.status === "running" && !task.owner && liveChat(task))
        setTaskFields(wiki, Tiddler, task.title, { "agent-lease": lease() });
    }
  };

  const handleTurnComplete = (chat: AgentChat) => {
    if (chat.kind === "task" && !stopped.delete(chat.id)) {
      const task = cardOf(chat);
      const reply = chat.messages[chat.messages.length - 1];
      if (task && reply?.role === "assistant") {
        const asks = !reply.error && parseOptionsBlock(reply.text).questions.length > 0;
        const status: TaskStatus = reply.error ? "failed" : asks ? "needs-input" : "done";
        const result = reply.error ?? readable(reply.text);
        setTaskFields(wiki, Tiddler, task.title, {
          "agent-status": status,
          // One line for a question, so a restart does not cut it off.
          "agent-result": asks ? result.replace(/\s*\n\s*/g, " ") : result,
          // The reply as sent, to ask again with the same choices once the chat is gone.
          "agent-question": asks ? JSON.stringify(reply.text) : "",
          "agent-lease": "",
        });
        addReply(wiki, Tiddler, {
          card: task.title,
          author: task.title,
          text: result,
          at: new Date(now()),
        });
        notices.push(`Task "${task.title}" is ${status}.\nResult: ${result}`);
      }
    }
    flush();
  };

  // Answering a needs-input card in its task chat puts the card back to running. A running card whose chat
  // is deleted, cleared or switched to another provider (no messages left) is stopped for good.
  let busy = new Set<string>();
  store.subscribe(() => {
    const chats = store.getSnapshot();
    const running = chats.filter((chat) => chat.kind === "task" && chat.running);
    for (const chat of running.filter((entry) => !busy.has(entry.id))) {
      const task = cardOf(chat);
      if (!task) continue;
      // The raw field: a card with an unknown status shows as needs-input but keeps its result.
      const asked = wiki.getTiddler(task.title)?.fields["agent-status"] === "needs-input";
      if (asked)
        setTaskFields(wiki, Tiddler, task.title, {
          "agent-status": "running",
          "agent-lease": lease(),
        });
      if (asked || task.status === "running") cardRuns.set(chat.id, chat);
    }
    busy = new Set(running.map((chat) => chat.id));
    for (const [id, run] of cardRuns) {
      const chat = chats.find((entry) => entry.id === id);
      if (chat?.running && chat.messages.length > 0) continue;
      cardRuns.delete(id);
      const task = cardOf(run);
      if (!chat?.messages.length && task?.status === "running") {
        setTaskFields(wiki, Tiddler, task.title, {
          "agent-status": "failed",
          "agent-result": "Stopped",
          "agent-lease": "",
        });
      }
    }
  });

  const text = (input: Record<string, unknown>, key: string) =>
    typeof input[key] === "string" ? (input[key] as string).trim() : "";

  /**
   * Applies a chat's board tool call: its own cards, and messages about a card, go on the board.
   * Returns why, when it refused to write.
   */
  const applyTool = (chat: Pick<AgentChat, "title">, name: TiddlyTool, input: Record<string, unknown>) => {
    const title = text(input, "title");
    if (name === "add_task" && title) {
      // A new card never writes over a tiddler, another card included.
      if (title.startsWith("$:/") || wiki.getTiddler(title)) return `Card not added: a note named ${title} exists`;
      const needs = Array.isArray(input.needs)
        ? input.needs.filter((need): need is string => typeof need === "string")
        : [];
      setTaskFields(wiki, Tiddler, title, {
        text: text(input, "brief"),
        ...(input.delegate === true
          ? { "agent-provider": input.provider === "codex" ? "codex" : "claude" }
          : { "agent-owner": chat.title }),
        "agent-status": "todo",
        "agent-needs": stringifyTwList(needs),
      });
      if (input.delegate === true) allowRun(wiki, title);
    }
    if (name === "update_task") {
      const card = readTasks(wiki).find((task) => task.title === title);
      const status = TASK_STATUSES.find((entry) => entry === input.status);
      if (!card || card.owner !== chat.title || !status) return;
      const note = text(input, "note");
      setTaskFields(
        wiki,
        Tiddler,
        title,
        note ? { "agent-status": status, "agent-result": note } : { "agent-status": status },
      );
      if (note)
        addReply(wiki, Tiddler, {
          card: title,
          author: chat.title,
          text: note,
          at: new Date(now()),
        });
    }
    const card = text(input, "task");
    if (name === "send_message" && card) {
      addReply(wiki, Tiddler, {
        card,
        author: chat.title,
        text: `To ${text(input, "to")}: ${text(input, "message")}`,
        at: new Date(now()),
      });
    }
  };

  return { tick, renew, handleTurnComplete, applyTool, answer };
};

const priorityRank = (task: TaskCard) =>
  task.priority ? TASK_PRIORITIES.indexOf(task.priority) : TASK_PRIORITIES.length;

/** Highest priority first; then the soonest due date, with undated cards last. */
export const compareTasks = (a: TaskCard, b: TaskCard): number =>
  priorityRank(a) - priorityRank(b) ||
  (a.due || "9999").localeCompare(b.due || "9999") ||
  a.title.localeCompare(b.title);

/** Tells a chat who it can message and which of its own cards are open. */
export const boardPrompt = (
  chat: Pick<AgentChat, "title" | "kind">,
  chats: Pick<AgentChat, "title" | "kind">[],
  tasks: TaskCard[],
): string => {
  const others = chats
    .filter((entry) => entry.title !== chat.title && entry.kind !== "task")
    .map((entry) => `"${entry.title}"`);
  const own = tasks
    .filter((task) => task.owner === chat.title && task.status !== "done")
    .map((task) => `- "${task.title}" (${task.status}${task.needs.length ? `, needs: ${task.needs.join(", ")}` : ""})`);
  return [
    `You are the chat "${chat.title}". Other chats you can reach with send_message: ${others.join(", ") || "none"}. ` +
      "Messages to you arrive as turns that start with 'Message from'; answer them with send_message, not in your reply.",
    "Track your own open tasks on the board with add_task and update_task; Tiddly does not run them for you. " +
      "Only add_task with delegate set to true hands a card to a subagent.",
    own.length ? `Your open cards:\n${own.join("\n")}` : "You have no open cards.",
  ].join("\n");
};
