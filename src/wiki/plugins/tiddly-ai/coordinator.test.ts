import { describe, expect, it, vi } from "vitest";

import { createAgentStore } from "./agent-store";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";
import {
  LEASE_MS,
  REPLY_TAG,
  addReply,
  blockedBy,
  boardPrompt,
  createCoordinator,
  readReplies,
  readTasks,
  type BoardWiki,
} from "./coordinator";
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
    filterTiddlers: (filter) => {
      const tag = filter.match(/tag\[([^\]]+)\]/)?.[1] ?? AGENT_TASK_TAG;
      return [...tiddlers.values()]
        .filter((t) => String(t.fields.tags ?? "") === tag)
        .map((t) => String(t.fields.title));
    },
  };
  const addTask = (title: string, fields: Record<string, unknown> = {}) =>
    wiki.addTiddler(
      new FakeTiddler({ title, tags: AGENT_TASK_TAG, "agent-status": "todo", text: `Brief for ${title}`, ...fields }),
    );
  return { wiki, tiddlers, addTask, field: (title: string, name: string) => tiddlers.get(title)?.fields[name] };
};

type PendingRun = {
  options: Omit<AiRunOptions, "cwd">;
  resolve: (result: AiRunResult) => void;
  reject: (error: Error) => void;
};

const setup = (clock = { now: 1_000_000 }, board = fakeWiki()) => {
  const runs: PendingRun[] = [];
  const api: TiddlyAiApi = {
    run: vi.fn(
      (options: Omit<AiRunOptions, "cwd">) =>
        new Promise<AiRunResult>((resolve, reject) => runs.push({ options, resolve, reject })),
    ),
    complete: vi.fn(),
    status: vi.fn(),
  };
  let coordinator: ReturnType<typeof createCoordinator> | null = null;
  const store = createAgentStore(api, { onTurnComplete: (chat) => coordinator?.handleTurnComplete(chat) });
  store.addChat({ kind: "orchestrator", title: "Orchestrator" });
  coordinator = createCoordinator({ wiki: board.wiki, Tiddler: FakeTiddler, store, now: () => clock.now });
  return { ...board, store, runs, coordinator, clock };
};

const ok = (text: string): AiRunResult => ({ text, providerSessionId: "s", costUsd: null, editedFiles: false });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("readTasks", () => {
  it("reads task cards with defaults", () => {
    const { wiki, addTask } = fakeWiki();
    addTask("Research", { "agent-provider": "codex" });
    addTask("Draft", { "agent-status": "weird" });
    expect(readTasks(wiki)).toEqual([
      {
        title: "Research",
        priority: null,
        labels: [],
        due: "",
        status: "todo",
        provider: "codex",
        brief: "Brief for Research",
        result: "",
        chatId: "",
        owner: "",
        needs: [],
        lease: 0,
      },
      {
        title: "Draft",
        priority: null,
        labels: [],
        due: "",
        status: "needs-input",
        provider: "claude",
        brief: "Brief for Draft",
        result: "",
        chatId: "",
        owner: "",
        needs: [],
        lease: 0,
      },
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

  it("leaves cards a chat owns to that chat", () => {
    const { addTask, runs, coordinator, field } = setup();
    addTask("Mine", { "agent-owner": "Reading list" });
    coordinator.tick();
    expect(runs).toHaveLength(0);
    expect(field("Mine", "agent-status")).toBe("todo");
  });

  it.each(["Done", "cancelled", "completed", ""])("does not run a card whose status is %j", (status) => {
    const { addTask, store, runs, coordinator, field } = setup();
    addTask("Old job", { "agent-status": status, "agent-result": "Finished last week", "agent-chat": "chat-0" });
    coordinator.tick();
    void store.send(store.addChat({ kind: "task", title: "Another" }), "go");
    expect(runs).toHaveLength(1);
    expect(field("Old job", "agent-status")).toBe(status);
    expect(field("Old job", "agent-result")).toBe("Finished last week");
  });

  it("starts a card only once every card it needs is done", async () => {
    const { addTask, runs, coordinator, wiki } = setup();
    addTask("Outline");
    addTask("Draft", { "agent-needs": "Outline [[Source list]]" });
    expect(blockedBy(readTasks(wiki).find((task) => task.title === "Draft")!, readTasks(wiki))).toEqual([
      "Outline",
      "Source list",
    ]);
    coordinator.tick();
    expect(runs.map((run) => run.options.prompt)).toEqual(["Brief for Outline"]);
    runs[0].resolve(ok("outlined"));
    await settle();
    addTask("Source list", { "agent-status": "done" });
    coordinator.tick();
    expect(runs.map((run) => run.options.prompt)).toContain("Brief for Draft");
  });

  it("leases a running card and renews the lease while its chat runs", () => {
    const { addTask, runs, coordinator, field, clock } = setup();
    addTask("Long");
    coordinator.tick();
    expect(field("Long", "agent-lease")).toBe(String(clock.now + LEASE_MS));
    clock.now += LEASE_MS - 1;
    coordinator.renew();
    expect(field("Long", "agent-lease")).toBe(String(clock.now + LEASE_MS));
    clock.now += LEASE_MS + 1;
    coordinator.tick();
    expect(runs).toHaveLength(1);
  });

  it("requeues a running card whose lease lapsed without a live chat, e.g. after a restart", () => {
    const { addTask, runs, coordinator, field, clock } = setup();
    addTask("Stale", { "agent-status": "running", "agent-chat": "chat-9", "agent-lease": String(clock.now - 1) });
    addTask("Fresh", { "agent-status": "running", "agent-chat": "chat-8", "agent-lease": String(clock.now + 1000) });
    coordinator.tick();
    expect(runs.map((run) => run.options.prompt)).toEqual(["Brief for Stale"]);
    expect(field("Fresh", "agent-status")).toBe("running");
  });

  it("keeps a new run's result off a card from before a reload", async () => {
    const before = setup();
    before.addTask("Old");
    before.coordinator.tick();
    before.runs[0].resolve(ok("old result"));
    await settle();

    const { addTask, runs, coordinator, field } = setup(before.clock, before);
    addTask("New");
    coordinator.tick();
    runs[0].resolve(ok("new result"));
    await settle();
    expect(field("Old", "agent-result")).toBe("old result");
    expect(field("New", "agent-status")).toBe("done");
    expect(field("New", "agent-result")).toBe("new result");
  });

  it("records each finished run in the card's thread", async () => {
    const { addTask, runs, coordinator, wiki } = setup();
    addTask("Research");
    coordinator.tick();
    runs[0].resolve(ok("Found three sources."));
    await settle();
    expect(readReplies(wiki, "Research")).toEqual([
      expect.objectContaining({ author: "Research", text: "Found three sources." }),
    ]);
  });
});

describe("replies", () => {
  it("keeps a card's thread as system tiddlers, oldest first", () => {
    const { wiki } = fakeWiki();
    addReply(wiki, FakeTiddler, {
      card: "Draft",
      author: "Orchestrator",
      text: "Start with the intro",
      at: new Date(2000),
    });
    addReply(wiki, FakeTiddler, { card: "Other", author: "X", text: "elsewhere", at: new Date(1500) });
    addReply(wiki, FakeTiddler, { card: "Draft", author: "Reading list", text: "Intro done", at: new Date(1000) });
    const replies = readReplies(wiki, "Draft");
    expect(replies.map((reply) => [reply.author, reply.text])).toEqual([
      ["Reading list", "Intro done"],
      ["Orchestrator", "Start with the intro"],
    ]);
    addReply(wiki, FakeTiddler, { card: "Draft", author: "Orchestrator", text: "Same moment", at: new Date(2000) });
    expect(readReplies(wiki, "Draft")).toHaveLength(3);
    const stored = wiki.getTiddler(replies[0].title)!.fields;
    expect(replies[0].title.startsWith("$:/agents/replies/Draft/")).toBe(true);
    expect(stored).toMatchObject({ tags: REPLY_TAG, "agent-reply-to": "Draft", "agent-author": "Reading list" });
  });
});

describe("board tools", () => {
  it("add_task puts a card owned by the calling chat on the board, and tick leaves it alone", () => {
    const { store, runs, coordinator, field } = setup();
    const chatId = store.addChat({ title: "Reading list" });
    const chat = store.getSnapshot().find((entry) => entry.id === chatId)!;
    coordinator.applyTool(chat, "add_task", {
      title: "Shortlist",
      brief: "Pick five",
      needs: ["Collect", "Rank them"],
    });
    expect(field("Shortlist", "agent-owner")).toBe("Reading list");
    expect(field("Shortlist", "agent-status")).toBe("todo");
    expect(field("Shortlist", "agent-needs")).toBe("Collect [[Rank them]]");
    expect(field("Shortlist", "text")).toBe("Pick five");
    coordinator.tick();
    expect(runs).toHaveLength(0);
  });

  it.each(["Plain note", "Old card", "$:/SiteTitle"])("add_task does not write over %s", (title) => {
    const { store, coordinator, wiki, addTask, tiddlers } = setup();
    wiki.addTiddler(new FakeTiddler({ title: "Plain note", tags: "work", text: "Mine" }));
    addTask("Old card", { "agent-status": "done" });
    const before = tiddlers.get(title)?.fields;
    const chat = store.getSnapshot()[0];
    expect(coordinator.applyTool(chat, "add_task", { title, brief: "Tidy it" })).toBe(
      `Card not added: a note named ${title} exists`,
    );
    expect(tiddlers.get(title)?.fields).toEqual(before);
  });

  it("update_task moves the chat's own card and adds its note to the thread; other cards are left alone", () => {
    const { store, coordinator, field, addTask, wiki } = setup();
    const chatId = store.addChat({ title: "Reading list" });
    const chat = store.getSnapshot().find((entry) => entry.id === chatId)!;
    addTask("Shortlist", { "agent-owner": "Reading list" });
    addTask("Theirs", { "agent-owner": "Someone else" });
    coordinator.applyTool(chat, "update_task", { title: "Shortlist", status: "done", note: "Picked five" });
    coordinator.applyTool(chat, "update_task", { title: "Theirs", status: "done" });
    expect(field("Shortlist", "agent-status")).toBe("done");
    expect(field("Shortlist", "agent-result")).toBe("Picked five");
    expect(readReplies(wiki, "Shortlist").map((reply) => [reply.author, reply.text])).toEqual([
      ["Reading list", "Picked five"],
    ]);
    expect(field("Theirs", "agent-status")).toBe("todo");
  });

  it("send_message about a card is kept in that card's thread", () => {
    const { store, coordinator, wiki } = setup();
    const chatId = store.addChat({ title: "Reading list" });
    const chat = store.getSnapshot().find((entry) => entry.id === chatId)!;
    coordinator.applyTool(chat, "send_message", { to: "Orchestrator", message: "Shortlist ready", task: "Shortlist" });
    coordinator.applyTool(chat, "send_message", { to: "Orchestrator", message: "untracked" });
    expect(readReplies(wiki, "Shortlist").map((reply) => [reply.author, reply.text])).toEqual([
      ["Reading list", "To Orchestrator: Shortlist ready"],
    ]);
  });

  it("boardPrompt names the other chats and the chat's own open cards", () => {
    const { wiki, addTask } = fakeWiki();
    addTask("Shortlist", { "agent-owner": "Reading list", "agent-needs": "Collect" });
    addTask("Done one", { "agent-owner": "Reading list", "agent-status": "done" });
    addTask("Other", { "agent-owner": "Trip plan" });
    const chats = [
      { title: "Orchestrator", kind: "orchestrator" },
      { title: "Reading list", kind: "chat" },
      { title: "Trip plan", kind: "chat" },
    ] as const;
    const prompt = boardPrompt({ title: "Reading list", kind: "chat" }, [...chats], readTasks(wiki));
    expect(prompt).toContain("send_message");
    expect(prompt).toContain('"Orchestrator", "Trip plan"');
    expect(prompt).toContain('- "Shortlist" (todo, needs: Collect)');
    expect(prompt).not.toContain("Done one");
    expect(prompt).not.toContain('"Other"');
  });
});

describe("add_task with Markdown storage", () => {
  it.each([
    ["yes", "text/x-markdown"],
    ["no", undefined],
  ])("setting %s gives the card type %s", (setting, type) => {
    const board = fakeWiki();
    board.wiki.addTiddler(new FakeTiddler({ title: "$:/config/tiddly/MarkdownStorage", text: setting }));
    const { coordinator } = setup(undefined, board);
    coordinator.applyTool({ title: "Orchestrator" }, "add_task", { title: "Boats", brief: "**Goal:** sail" });
    expect(board.field("Boats", "type")).toBe(type);
  });
});
