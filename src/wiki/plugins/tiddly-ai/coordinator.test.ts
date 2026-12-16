import { describe, expect, it, vi } from "vitest";

import { createAgentStore } from "./agent-store";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";
import { createCoordinator, readTasks, type BoardWiki } from "./coordinator";
import { AGENT_TASK_TAG } from "./orchestrator";

class FakeTiddler {
  fields: Record<string, unknown>;
  constructor(...parts: (Record<string, unknown> | { fields: Record<string, unknown> } | undefined)[]) {
    this.fields = Object.assign({}, ...parts.map((part) => (part && "fields" in part ? part.fields : part)));
  }
}

const fakeWiki = () => {
  const tiddlers = new Map<string, FakeTiddler>();
  const wiki: BoardWiki = {
    getTiddler: (title) => tiddlers.get(title),
    addTiddler: (tiddler) => tiddlers.set(String((tiddler as FakeTiddler).fields.title), tiddler as FakeTiddler),
    filterTiddlers: () =>
      [...tiddlers.values()].filter((t) => String(t.fields.tags ?? "").includes(AGENT_TASK_TAG)).map((t) => String(t.fields.title)),
  };
  const addTask = (title: string, fields: Record<string, unknown> = {}) =>
    wiki.addTiddler(new FakeTiddler({ title, tags: AGENT_TASK_TAG, "agent-status": "todo", text: `Brief for ${title}`, ...fields }));
  return { wiki, tiddlers, addTask, field: (title: string, name: string) => tiddlers.get(title)?.fields[name] };
};

type PendingRun = { options: Omit<AiRunOptions, "cwd">; resolve: (result: AiRunResult) => void; reject: (error: Error) => void };

const setup = () => {
  const runs: PendingRun[] = [];
  const api: TiddlyAiApi = {
    run: vi.fn((options: Omit<AiRunOptions, "cwd">) => new Promise<AiRunResult>((resolve, reject) => runs.push({ options, resolve, reject }))),
    complete: vi.fn(),
    status: vi.fn(),
  };
  const board = fakeWiki();
  let coordinator: ReturnType<typeof createCoordinator> | null = null;
  const store = createAgentStore(api, { onTurnComplete: (chat) => coordinator?.handleTurnComplete(chat) });
  store.addChat({ kind: "orchestrator", title: "Orchestrator" });
  coordinator = createCoordinator({ wiki: board.wiki, Tiddler: FakeTiddler, store });
  return { ...board, store, runs, coordinator };
};

const ok = (text: string): AiRunResult => ({ text, providerSessionId: "s", costUsd: null, editedFiles: false });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("readTasks", () => {
  it("reads task cards with defaults", () => {
    const { wiki, addTask } = fakeWiki();
    addTask("Research", { "agent-provider": "codex" });
    addTask("Draft", { "agent-status": "weird" });
    expect(readTasks(wiki)).toEqual([
      { title: "Research", priority: null, labels: [], due: "", status: "todo", provider: "codex", brief: "Brief for Research", result: "", chatId: "" },
      { title: "Draft", priority: null, labels: [], due: "", status: "todo", provider: "claude", brief: "Brief for Draft", result: "", chatId: "" },
    ]);
  });
});

describe("createCoordinator", () => {
  it("runs a todo card in its own task chat and writes the result back", async () => {
    const { addTask, store, runs, coordinator, field } = setup();
    addTask("Research", { "agent-provider": "codex" });
    coordinator.tick();
    coordinator.tick();

    const chat = store.getSnapshot().find((entry) => entry.kind === "task")!;
    expect(chat).toMatchObject({ title: "Research", provider: "codex" });
    expect(runs).toHaveLength(1);
    expect(runs[0].options.prompt).toBe("Brief for Research");
    expect(field("Research", "agent-status")).toBe("running");
    expect(field("Research", "agent-chat")).toBe(chat.id);

    runs[0].resolve(ok("Found three sources."));
    await settle();
    expect(field("Research", "agent-status")).toBe("done");
    expect(field("Research", "agent-result")).toBe("Found three sources.");
    expect(runs[1].options.prompt).toBe('Task "Research" is done.\nResult: Found three sources.');
  });

  it("marks a card needs-input when the subagent asks a question, and failed on errors", async () => {
    const { addTask, store, runs, coordinator, field } = setup();
    addTask("Ask");
    addTask("Break");
    coordinator.tick();
    runs[0].resolve(ok('Which?\n```options\n{"question":"Which?","options":["a"]}\n```'));
    runs[1].reject(new Error("Not logged in"));
    await settle();
    expect(field("Ask", "agent-status")).toBe("needs-input");
    expect(field("Break", "agent-status")).toBe("failed");
    expect(field("Break", "agent-result")).toBe("Not logged in");

    void store.send(String(field("Ask", "agent-chat")), "Which?: a");
    expect(field("Ask", "agent-status")).toBe("running");
  });

  it("queues notices while the orchestrator is busy and sends them together", async () => {
    const { addTask, store, runs, coordinator } = setup();
    void store.send("orchestrator", "plan");
    addTask("A");
    addTask("B");
    coordinator.tick();
    runs[1].resolve(ok("a done"));
    runs[2].resolve(ok("b done"));
    await settle();
    expect(runs).toHaveLength(3);
    runs[0].resolve(ok("planned"));
    await settle();
    expect(runs[3].options.prompt).toBe('Task "A" is done.\nResult: a done\n\nTask "B" is done.\nResult: b done');
  });
});
