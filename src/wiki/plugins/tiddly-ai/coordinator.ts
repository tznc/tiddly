import { parseTwList } from "../shared-tags";
import type { AgentChat, AgentStore } from "./agent-store";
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
}

export interface BoardWiki extends WikiLike {
  filterTiddlers(filter: string): string[];
  addEventListener?(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  removeEventListener?(type: "change", listener: (changes: Record<string, unknown>) => void): void;
}

const TASK_FILTER = `[all[tiddlers]tag[${AGENT_TASK_TAG}]!has[draft.of]]`;

export const subagentPrompt = (title: string) =>
  `You are a subagent working on the task card "${title}". Do only that task. Do not create task cards. ` +
  "Your final reply is recorded on the card as its result, so end with a short summary of what you did or found.";

/** Field set to `yes` on a card that is hidden from the board. */
export const ARCHIVED_FIELD = "agent-archived";

export const readTasks = (wiki: BoardWiki): TaskCard[] =>
  wiki
    .filterTiddlers(TASK_FILTER)
    .filter((title) => wiki.getTiddler(title)?.fields[ARCHIVED_FIELD] !== "yes")
    .map((title) => {
    const fields = wiki.getTiddler(title)?.fields ?? {};
    const status = String(fields["agent-status"] ?? "todo") as TaskStatus;
    return {
      title,
      priority: TASK_PRIORITIES.find((priority) => priority === fields["agent-priority"]) ?? null,
      labels: parseTwList(fields["agent-labels"]),
      due: String(fields["agent-due"] ?? ""),
      status: TASK_STATUSES.includes(status) ? status : "todo",
      provider: fields["agent-provider"] === "codex" ? "codex" : "claude",
      brief: String(fields.text ?? ""),
      result: String(fields["agent-result"] ?? ""),
      chatId: String(fields["agent-chat"] ?? ""),
    };
  });

export const setTaskFields = (wiki: BoardWiki, Tiddler: TiddlerConstructor, title: string, fields: Record<string, unknown>) => {
  const current = wiki.getTiddler(title);
  wiki.addTiddler(new Tiddler(current?.fields ?? { title, tags: AGENT_TASK_TAG }, fields, { modified: new Date() }));
};

interface CoordinatorOptions {
  wiki: BoardWiki;
  Tiddler: TiddlerConstructor;
  store: AgentStore;
}

/**
 * Runs the board: each `todo` card gets a task chat, and each finished task updates its
 * card and is reported to the orchestrator. Call `tick` when tiddlers change and
 * `handleTurnComplete` from the store's `onTurnComplete`.
 */
export const createCoordinator = ({ wiki, Tiddler, store }: CoordinatorOptions) => {
  const notices: string[] = [];

  const orchestrator = () => store.getSnapshot().find((chat) => chat.kind === "orchestrator");
  const flush = () => {
    const target = orchestrator();
    if (!target || target.running || notices.length === 0) return;
    void store.send(target.id, notices.splice(0).join("\n\n"));
  };

  const tick = () => {
    for (const task of readTasks(wiki)) {
      if (task.status !== "todo") continue;
      const chatId = store.addChat({ kind: "task", title: task.title, provider: task.provider });
      setTaskFields(wiki, Tiddler, task.title, { "agent-status": "running", "agent-chat": chatId, "agent-result": "" });
      void store.send(chatId, task.brief || task.title);
    }
  };

  const handleTurnComplete = (chat: AgentChat) => {
    if (chat.kind === "task") {
      const task = readTasks(wiki).find((entry) => entry.chatId === chat.id);
      const reply = chat.messages[chat.messages.length - 1];
      if (task && reply?.role === "assistant") {
        const status: TaskStatus = reply.error
          ? "failed"
          : parseOptionsBlock(reply.text).questions.length > 0
            ? "needs-input"
            : "done";
        const result = reply.error ?? reply.text;
        setTaskFields(wiki, Tiddler, task.title, { "agent-status": status, "agent-result": result });
        notices.push(`Task "${task.title}" is ${status}.\nResult: ${result}`);
      }
    }
    flush();
  };

  // Answering a needs-input card in its task chat puts the card back to running.
  store.subscribe(() => {
    const running = new Set(store.getSnapshot().filter((chat) => chat.kind === "task" && chat.running).map((chat) => chat.id));
    for (const task of readTasks(wiki)) {
      if (task.status === "needs-input" && running.has(task.chatId)) {
        setTaskFields(wiki, Tiddler, task.title, { "agent-status": "running" });
      }
    }
  });

  return { tick, handleTurnComplete };
};

const priorityRank = (task: TaskCard) => (task.priority ? TASK_PRIORITIES.indexOf(task.priority) : TASK_PRIORITIES.length);

/** Highest priority first; then the soonest due date, with undated cards last. */
export const compareTasks = (a: TaskCard, b: TaskCard): number =>
  priorityRank(a) - priorityRank(b) || (a.due || "9999").localeCompare(b.due || "9999") || a.title.localeCompare(b.title);
