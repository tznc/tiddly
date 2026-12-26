import { describe, expect, it, vi } from "vitest";

import { createAgentStore, type AgentStore } from "./agent-store";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";
import {
  LEASE_MS,
  REPLY_TAG,
  addReply,
  allowRun,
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
      new FakeTiddler({
        title,
        tags: AGENT_TASK_TAG,
        "agent-status": "todo",
        text: `Brief for ${title}`,
        ...fields,
      }),
    );
  return {
    wiki,
    tiddlers,
    addTask,
    field: (title: string, name: string) => tiddlers.get(title)?.fields[name],
  };
};

type PendingRun = {
  options: Omit<AiRunOptions, "cwd">;
  resolve: (result: AiRunResult) => void;
  reject: (error: Error) => void;
};

const setup = (clock = { now: 1_000_000 }) => {
  const runs: PendingRun[] = [];
  const api: TiddlyAiApi = {
    run: vi.fn(
      (options: Omit<AiRunOptions, "cwd">) =>
        new Promise<AiRunResult>((resolve, reject) => runs.push({ options, resolve, reject })),
    ),
    complete: vi.fn(),
    status: vi.fn(),
  };
  const board = fakeWiki();
  let coordinator: ReturnType<typeof createCoordinator> | null = null;
  const store = createAgentStore(api, {
    onTurnComplete: (chat) => coordinator?.handleTurnComplete(chat),
  });
  store.addChat({ kind: "orchestrator", title: "Orchestrator" });
  coordinator = createCoordinator({
    wiki: board.wiki,
    Tiddler: FakeTiddler,
    store,
    now: () => clock.now,
  });
  const addTask = (title: string, fields?: Record<string, unknown>) => {
    board.addTask(title, fields);
    allowRun(board.wiki, title);
  };
  return { ...board, addTask, importTask: board.addTask, store, runs, coordinator, clock };
};

const ok = (text: string): AiRunResult => ({
  text,
  providerSessionId: "s",
  costUsd: null,
  editedFiles: false,
});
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

  it("does not start a card that this session did not make: an import, a sync, a file or a reload", () => {
    const { importTask, runs, coordinator, field } = setup();
    importTask("Imported", { "agent-run": "yes", "agent-consent": "yes" });
    coordinator.tick();
    expect(runs).toHaveLength(0);
    expect(field("Imported", "agent-status")).toBe("todo");
  });

  it("runs at most 3 cards at once and starts the rest as runs finish", async () => {
    const { addTask, runs, coordinator, field } = setup();
    for (const title of ["A", "B", "C", "D", "E"]) addTask(title);
    coordinator.tick();
    coordinator.tick();
    expect(runs).toHaveLength(3);
    expect(field("D", "agent-status")).toBe("todo");
    runs[0].resolve(ok("a done"));
    await settle();
    coordinator.tick();
    expect(runs.map((run) => run.options.prompt)).toContain("Brief for D");
    expect(field("E", "agent-status")).toBe("todo");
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

  const QUESTION = 'Which name?\n```options\n{"question":"Pick a name","options":["Ada","Bo"]}\n```';

  it("writes a task question as one readable line on the card, not as the options block", async () => {
    const { wiki, addTask, runs, coordinator, field } = setup();
    addTask("Ask");
    coordinator.tick();
    runs[0].resolve(ok(QUESTION));
    await settle();
    const readable = "Which name?\nPick a name (Ada / Bo)";
    expect(field("Ask", "agent-result")).toBe("Which name? Pick a name (Ada / Bo)");
    expect(field("Ask", "agent-question")).not.toContain("\n");
    expect(readReplies(wiki, "Ask")[0].text).toBe(readable);
    expect(runs[1].options.prompt).toBe(`Task "Ask" is needs-input.\nResult: ${readable}`);
  });

  it("asks a question again in a new chat when the card's chat is gone", async () => {
    const { addTask, store, runs, coordinator, field } = setup();
    addTask("Ask");
    coordinator.tick();
    runs[0].resolve(ok(QUESTION));
    await settle();
    store.deleteChat(String(field("Ask", "agent-chat")));

    expect(coordinator.answer("Ask")).toBe(true);
    expect(coordinator.answer("Ask")).toBe(true);
    const chats = store.getSnapshot().filter((chat) => chat.kind === "task");
    expect(chats).toHaveLength(1);
    expect(chats[0]).toMatchObject({ title: "Ask", open: true, focus: true });
    expect(chats[0].messages.map((message) => message.text)).toEqual(["Brief for Ask", QUESTION]);
    expect(field("Ask", "agent-chat")).toBe(chats[0].id);
    expect(runs).toHaveLength(2);

    void store.send(chats[0].id, "Pick a name: Ada");
    expect(field("Ask", "agent-status")).toBe("running");
    expect(runs[2].options.prompt).toContain("Brief for Ask");
    expect(runs[2].options.prompt).toContain(QUESTION);
    expect(runs[2].options.prompt).toMatch(/Pick a name: Ada$/);
    runs[2].resolve(ok("Named it Ada."));
    await settle();
    expect(field("Ask", "agent-status")).toBe("done");
    void store.send(chats[0].id, "thanks");
    expect(runs.at(-1)!.options.prompt).toBe("thanks");
  });

  it("opens the chat that owns a waiting card, and nothing when no chat can take the answer", () => {
    const { importTask, store, runs, coordinator } = setup();
    const owner = store.addChat({ title: "Reading list" });
    store.setOpen(owner, false);
    importTask("Mine", { "agent-status": "needs-input", "agent-owner": "Reading list" });
    importTask("Orphan", { "agent-status": "needs-input", "agent-owner": "Gone chat" });
    importTask("Silent", { "agent-status": "needs-input" });
    expect(coordinator.answer("Mine")).toBe(true);
    expect(store.getSnapshot().find((chat) => chat.id === owner)).toMatchObject({ open: true, focus: true });
    expect(coordinator.answer("Orphan")).toBe(false);
    expect(coordinator.answer("Silent")).toBe(false);
    expect(runs).toHaveLength(0);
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
    addTask("Old job", {
      "agent-status": status,
      "agent-result": "Finished last week",
      "agent-chat": "chat-0",
    });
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

  it("fails a running card whose lease lapsed without a live chat, and Retry starts it", () => {
    const { addTask, runs, coordinator, field, clock } = setup();
    addTask("Stale", {
      "agent-status": "running",
      "agent-chat": "chat-9",
      "agent-lease": String(clock.now - 1),
    });
    addTask("Fresh", {
      "agent-status": "running",
      "agent-chat": "chat-8",
      "agent-lease": String(clock.now + 1000),
    });
    coordinator.tick();
    expect(runs).toHaveLength(0);
    expect(field("Stale", "agent-status")).toBe("failed");
    expect(field("Stale", "agent-result")).toBe("The run was interrupted");
    expect(field("Stale", "agent-lease")).toBe("");
    expect(field("Fresh", "agent-status")).toBe("running");
    addTask("Stale", { "agent-status": "todo" });
    coordinator.tick();
    expect(runs.map((run) => run.options.prompt)).toEqual(["Brief for Stale"]);
  });

  const discards: [string, (store: AgentStore, id: string) => void][] = [
    ["deleted", (store, id) => store.deleteChat(id)],
    ["cleared", (store, id) => store.clear(id)],
    ["switched to another provider", (store, id) => store.setProvider(id, "codex")],
  ];
  it.each(discards)("fails a running card whose chat is %s, and does not run it again", async (_, discard) => {
    const { addTask, store, runs, coordinator, field, clock } = setup();
    addTask("Edit");
    coordinator.tick();
    discard(store, String(field("Edit", "agent-chat")));
    expect(runs[0].options.signal?.aborted).toBe(true);
    runs[0].reject(new Error("aborted"));
    await settle();
    expect(field("Edit", "agent-status")).toBe("failed");
    expect(field("Edit", "agent-result")).toBe("Stopped");
    expect(field("Edit", "agent-lease")).toBe("");
    clock.now += LEASE_MS * 2;
    coordinator.tick();
    expect(runs).toHaveLength(1);
  });

  it.each([
    ["moved to Done", { "agent-status": "done" }],
    ["moved to Needs input", { "agent-status": "needs-input" }],
    ["archived", { "agent-archived": "yes" }],
    ["trashed", null],
  ])("stops the run of a card that is %s, and leaves the card as it is", async (_, change) => {
    const { addTask, tiddlers, wiki, runs, coordinator } = setup();
    addTask("Edit");
    coordinator.tick();
    if (change) wiki.addTiddler(new FakeTiddler(tiddlers.get("Edit")!, change));
    else tiddlers.delete("Edit");
    const after = tiddlers.get("Edit")?.fields;
    coordinator.tick();
    expect(runs[0].options.signal?.aborted).toBe(true);
    runs[0].reject(new Error("aborted"));
    await settle();
    expect(tiddlers.get("Edit")?.fields).toEqual(after);
    expect(runs).toHaveLength(1);
  });

  it("stops the first run of a card moved back to Todo before it starts another", async () => {
    const { addTask, tiddlers, wiki, runs, coordinator, field } = setup();
    addTask("Edit");
    coordinator.tick();
    wiki.addTiddler(new FakeTiddler(tiddlers.get("Edit")!, { "agent-status": "todo" }));
    coordinator.tick();
    expect(runs).toHaveLength(1);
    allowRun(wiki, "Edit");
    coordinator.tick();
    expect(runs.map((run) => run.options.signal?.aborted)).toEqual([true, false]);
    runs[0].reject(new Error("aborted"));
    await settle();
    expect(field("Edit", "agent-status")).toBe("running");
  });

  it("keeps a renamed card's run, and records its result on the new title", async () => {
    const { addTask, tiddlers, wiki, runs, coordinator, field, clock } = setup();
    addTask("Old name");
    coordinator.tick();
    wiki.addTiddler(new FakeTiddler(tiddlers.get("Old name")!, { title: "New name" }));
    tiddlers.delete("Old name");
    clock.now += LEASE_MS + 1;
    coordinator.tick();
    expect(runs).toHaveLength(1);
    expect(runs[0].options.signal?.aborted).toBe(false);
    runs[0].resolve(ok("finished"));
    await settle();
    expect(field("New name", "agent-status")).toBe("done");
  });

  it.each(["done", "running"])("keeps a renamed card's run when an older %s card holds its chat id", async (status) => {
    const { addTask, tiddlers, wiki, runs, coordinator, field, clock } = setup();
    addTask("Aardvark", { "agent-status": status, "agent-chat": "chat-0", "agent-lease": clock.now + LEASE_MS });
    addTask("Bravo");
    coordinator.tick();
    wiki.addTiddler(new FakeTiddler(tiddlers.get("Bravo")!, { title: "Bravo renamed" }));
    tiddlers.delete("Bravo");
    clock.now += LEASE_MS + 1;
    coordinator.tick();
    expect(runs[0].options.signal?.aborted).toBe(false);
    runs[0].resolve(ok("finished"));
    await settle();
    expect(field("Bravo renamed", "agent-status")).toBe("done");
    expect(field("Aardvark", "agent-status")).toBe(status === "done" ? "done" : "failed");
  });

  it("does not stop a follow-up question in a finished card's chat", async () => {
    const { addTask, store, runs, coordinator, field } = setup();
    addTask("Research");
    coordinator.tick();
    runs[0].resolve(ok("done"));
    await settle();
    void store.send(String(field("Research", "agent-chat")), "Why?");
    coordinator.tick();
    expect(runs[runs.length - 1].options.signal?.aborted).toBe(false);
  });

  it("records each finished run in the card's thread", async () => {
    const { addTask, runs, coordinator, wiki } = setup();
    addTask("Research");
    coordinator.tick();
    runs[0].resolve(ok("Found three sources."));
    await settle();
    expect(readReplies(wiki, "Research")).toEqual([
      expect.objectContaining({
        author: "Research",
        text: "Found three sources.",
      }),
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
    addReply(wiki, FakeTiddler, {
      card: "Other",
      author: "X",
      text: "elsewhere",
      at: new Date(1500),
    });
    addReply(wiki, FakeTiddler, {
      card: "Draft",
      author: "Reading list",
      text: "Intro done",
      at: new Date(1000),
    });
    const replies = readReplies(wiki, "Draft");
    expect(replies.map((reply) => [reply.author, reply.text])).toEqual([
      ["Reading list", "Intro done"],
      ["Orchestrator", "Start with the intro"],
    ]);
    addReply(wiki, FakeTiddler, {
      card: "Draft",
      author: "Orchestrator",
      text: "Same moment",
      at: new Date(2000),
    });
    expect(readReplies(wiki, "Draft")).toHaveLength(3);
    const stored = wiki.getTiddler(replies[0].title)!.fields;
    expect(replies[0].title.startsWith("$:/agents/replies/Draft/")).toBe(true);
    expect(stored).toMatchObject({
      tags: REPLY_TAG,
      "agent-reply-to": "Draft",
      "agent-author": "Reading list",
    });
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

  it("add_task with delegate gives the card to a subagent, which starts by itself", () => {
    const { store, runs, coordinator, field } = setup();
    const chat = store.getSnapshot()[0];
    coordinator.applyTool(chat, "add_task", { title: "Research", brief: "Find it", delegate: true, provider: "codex" });
    expect(field("Research", "agent-owner")).toBeUndefined();
    expect(field("Research", "agent-provider")).toBe("codex");
    coordinator.tick();
    expect(runs.map((run) => run.options.prompt)).toEqual(["Find it"]);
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
    coordinator.applyTool(chat, "update_task", {
      title: "Shortlist",
      status: "done",
      note: "Picked five",
    });
    coordinator.applyTool(chat, "update_task", {
      title: "Theirs",
      status: "done",
    });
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
    coordinator.applyTool(chat, "send_message", {
      to: "Orchestrator",
      message: "Shortlist ready",
      task: "Shortlist",
    });
    coordinator.applyTool(chat, "send_message", {
      to: "Orchestrator",
      message: "untracked",
    });
    expect(readReplies(wiki, "Shortlist").map((reply) => [reply.author, reply.text])).toEqual([
      ["Reading list", "To Orchestrator: Shortlist ready"],
    ]);
  });

  it("boardPrompt names the other chats and the chat's own open cards", () => {
    const { wiki, addTask } = fakeWiki();
    addTask("Shortlist", {
      "agent-owner": "Reading list",
      "agent-needs": "Collect",
    });
    addTask("Done one", {
      "agent-owner": "Reading list",
      "agent-status": "done",
    });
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
