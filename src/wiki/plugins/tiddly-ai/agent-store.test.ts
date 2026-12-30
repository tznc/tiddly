import { describe, expect, it, vi } from "vitest";

import { createAgentStore } from "./agent-store";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";

type PendingRun = {
  options: Omit<AiRunOptions, "cwd">;
  resolve: (result: AiRunResult) => void;
  reject: (error: Error) => void;
};

const fakeApi = () => {
  const runs: PendingRun[] = [];
  const api: TiddlyAiApi = {
    run: vi.fn(
      (options: Omit<AiRunOptions, "cwd">) =>
        new Promise<AiRunResult>((resolve, reject) => {
          runs.push({ options, resolve, reject });
          options.signal?.addEventListener("abort", () => reject(new Error("AI run cancelled")));
        }),
    ),
    complete: vi.fn(),
    status: vi.fn(),
  };
  return { api, runs };
};

const result = (text: string, providerSessionId: string | null = "s1"): AiRunResult => ({
  text,
  providerSessionId,
  costUsd: null,
  editedFiles: false,
});

describe("createAgentStore", () => {
  it("adds chats with a provider and notifies subscribers with new snapshots", () => {
    const { api } = fakeApi();
    const store = createAgentStore(api);
    const listener = vi.fn();
    store.subscribe(listener);
    const before = store.getSnapshot();
    const id = store.addChat({ provider: "codex" });
    expect(store.getSnapshot()).not.toBe(before);
    expect(store.getSnapshot()).toEqual([
      expect.objectContaining({ id, provider: "codex", messages: [], running: false, minimized: false }),
    ]);
    expect(listener).toHaveBeenCalled();
  });

  it("streams a reply into the chat and resumes the provider session next turn", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api, { systemPrompt: () => "sys" });
    const id = store.addChat({ provider: "codex" });

    const first = store.send(id, "hello");
    expect(runs[0].options).toMatchObject({ prompt: "hello", provider: "codex", systemPrompt: "sys" });
    expect(runs[0].options.resumeSessionId).toBeUndefined();
    runs[0].options.onEvent?.({ kind: "textDelta", text: "Hi " });
    runs[0].options.onEvent?.({ kind: "toolUse", id: "t", name: "Edit", input: { file_path: "/w/tiddlers/A.tid" } });
    const chat = () => store.getSnapshot()[0];
    expect(chat().running).toBe(true);
    expect(chat().messages).toEqual([
      { role: "user", text: "hello", tools: [] },
      { role: "assistant", text: "Hi ", tools: ["Edit A.tid"] },
    ]);
    runs[0].resolve(result("Hi "));
    await first;
    expect(chat()).toMatchObject({ running: false, providerSessionId: "s1" });
    expect(chat().messages[1].text).toBe("Hi ");

    void store.send(id, "again");
    expect(runs[1].options.resumeSessionId).toBe("s1");
  });

  it("records errors and stop cancels the run", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({});
    const pending = store.send(id, "hi");
    store.stop(id);
    await pending;
    expect(store.getSnapshot()[0].messages[1].error).toMatch(/cancelled/);
    expect(store.getSnapshot()[0].running).toBe(false);
    expect(runs).toHaveLength(1);
  });

  it.each([
    ["Claude", "Done."],
    ["Codex", "\n\nDone."],
  ])("keeps the text written before a tool call when the %s run ends", async (_, after) => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({});
    const pending = store.send(id, "list them");
    runs[0].options.onEvent?.({ kind: "textDelta", text: "1. a\n2. b" });
    runs[0].options.onEvent?.({ kind: "toolUse", id: "t1", name: "Read", input: {} });
    runs[0].options.onEvent?.({ kind: "textDelta", text: after });
    runs[0].resolve(result("Done."));
    await pending;
    expect(store.getSnapshot()[0].messages[1].text).toBe("1. a\n2. b\n\nDone.");
  });

  it("uses the final result when nothing was streamed", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({});
    const pending = store.send(id, "hi");
    runs[0].resolve(result("Hello."));
    await pending;
    expect(store.getSnapshot()[0].messages[1].text).toBe("Hello.");
  });

  it("resumes the session of a first reply that failed part way", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({ provider: "openai" });
    const first = store.send(id, "plan my reading list");
    runs[0].reject(Object.assign(new Error("cut off"), { providerSessionId: "s1" }));
    await first;
    void store.send(id, "continue");
    expect(runs[1].options.resumeSessionId).toBe("s1");
  });

  it("ignores sends while a run is in progress", () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({});
    void store.send(id, "one");
    void store.send(id, "two");
    expect(runs).toHaveLength(1);
  });

  it("switching provider starts a new conversation", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({ provider: "claude" });
    const pending = store.send(id, "hi");
    runs[0].resolve(result("ok"));
    await pending;
    store.setProvider(id, "codex");
    expect(store.getSnapshot()[0]).toMatchObject({ provider: "codex", messages: [], providerSessionId: undefined });
  });

  it("runs with the chat's model; switching provider sets its model, changing model keeps the session", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({ provider: "hosted", model: "luna" });
    const pending = store.send(id, "hi");
    expect(runs[0].options).toMatchObject({ provider: "hosted", model: "luna" });
    runs[0].resolve(result("ok"));
    await pending;
    store.setModel(id, "big");
    expect(store.getSnapshot()[0]).toMatchObject({ model: "big", providerSessionId: "s1" });
    store.setProvider(id, "openai", "gpt-x");
    expect(store.getSnapshot()[0]).toMatchObject({ provider: "openai", model: "gpt-x", providerSessionId: undefined });
  });

  it("flags a chat that needs an upgrade until a turn succeeds", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({ provider: "hosted", model: "big" });
    const first = store.send(id, "hi");
    runs[0].options.onEvent?.({ kind: "quota", remaining: 0, upgradeRequired: true });
    runs[0].reject(new Error("model requires a paid plan"));
    await first;
    expect(store.getSnapshot()[0].upgradeRequired).toBe(true);
    const second = store.send(id, "again");
    runs[1].resolve(result("ok"));
    await second;
    expect(store.getSnapshot()[0].upgradeRequired).toBe(false);
  });

  it("minimises, clears and deletes chats; deleting cancels its run", () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const a = store.addChat({ title: "A" });
    const b = store.addChat({ title: "B" });
    store.setMinimized(a, true);
    expect(store.getSnapshot().map((chat) => chat.minimized)).toEqual([true, false]);
    void store.send(b, "hi");
    const signal = runs[0].options.signal;
    store.deleteChat(b);
    expect(signal?.aborted).toBe(true);
    expect(store.getSnapshot().map((chat) => chat.title)).toEqual(["A"]);
    store.clear(a);
    expect(store.getSnapshot()[0].messages).toEqual([]);
  });

  it("restores a pinned orchestrator that cannot be deleted and reports finished turns", async () => {
    const { api, runs } = fakeApi();
    const onTurnComplete = vi.fn();
    const store = createAgentStore(api, { onTurnComplete });
    const id = store.addChat({
      kind: "orchestrator",
      title: "Orchestrator",
      provider: "codex",
      messages: [{ role: "user", text: "earlier", tools: [] }],
      providerSessionId: "s0",
    });
    expect(store.getSnapshot()[0]).toMatchObject({
      kind: "orchestrator",
      providerSessionId: "s0",
      messages: [{ text: "earlier" }],
    });
    store.deleteChat(id);
    expect(store.getSnapshot()).toHaveLength(1);

    const pending = store.send(id, "next");
    expect(runs[0].options.resumeSessionId).toBe("s0");
    runs[0].resolve(result("ok", "s0"));
    await pending;
    expect(onTurnComplete).toHaveBeenCalledWith(
      expect.objectContaining({ id, running: false, messages: expect.any(Array) }),
    );
    expect(onTurnComplete.mock.calls[0][0].messages).toHaveLength(3);
  });

  it("opens new user chats; orchestrator and task chats start closed", () => {
    const store = createAgentStore(fakeApi().api);
    const chatId = store.addChat({});
    const task = store.addChat({ kind: "task", title: "T" });
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    expect(store.getSnapshot().map((chat) => [chat.kind, chat.open])).toEqual([
      ["orchestrator", false],
      ["chat", true],
      ["task", false],
    ]);
    store.setMinimized(chatId, true);
    store.setOpen(chatId, false);
    store.setOpen(task, true);
    expect(store.getSnapshot().map((chat) => chat.open)).toEqual([false, false, true]);
    store.setOpen(chatId, true);
    expect(store.getSnapshot()[1]).toMatchObject({ open: true, minimized: false });
  });

  it("replacing the orchestrator keeps its window state", () => {
    const store = createAgentStore(fakeApi().api);
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    store.setOpen("orchestrator", true);
    store.setMinimized("orchestrator", true);
    store.addChat({ kind: "orchestrator", title: "Orchestrator", provider: "codex" });
    expect(store.getSnapshot()).toEqual([expect.objectContaining({ provider: "codex", open: true, minimized: true })]);
  });

  it("new chats default to kind chat", () => {
    const store = createAgentStore(fakeApi().api);
    store.addChat({});
    expect(store.getSnapshot()[0].kind).toBe("chat");
  });

  it("moves a chat into another chat's place, keeping the orchestrator first", () => {
    const { api } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    const a = store.addChat({ title: "A" });
    const b = store.addChat({ title: "B" });
    const c = store.addChat({ title: "C" });
    const titles = () => store.getSnapshot().map((chat) => chat.title);
    store.moveChat(a, c);
    expect(titles()).toEqual(["Orchestrator", "B", "C", "A"]);
    store.moveChat(a, b);
    expect(titles()).toEqual(["Orchestrator", "A", "B", "C"]);
    store.moveChat(c, "orchestrator");
    store.moveChat("orchestrator", c);
    expect(titles()).toEqual(["Orchestrator", "A", "B", "C"]);
  });

  it("offers chat tools to every chat's runs", () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator" });
    const chat = store.addChat({});
    void store.send("orchestrator", "hi");
    void store.send(chat, "hi");
    expect(runs.map((run) => run.options.chatTools)).toEqual([true, true]);
  });

  it("delivers send_message to the named chat as a new turn, and passes tool calls to onToolUse", () => {
    const { api, runs } = fakeApi();
    const onToolUse = vi.fn();
    const store = createAgentStore(api, { onToolUse });
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    const reader = store.addChat({ title: "Reading list" });
    void store.send(reader, "go");
    const input = { to: "orchestrator", message: "List is ready", task: "Reading list" };
    runs[0].options.onEvent?.({ kind: "toolUse", id: "t", name: "mcp__tiddly__send_message", input });
    expect(runs[1].options.prompt).toBe('Message from "Reading list": List is ready');
    expect(store.getSnapshot()[1].messages[1].tools).toEqual(["Message to Orchestrator"]);
    expect(onToolUse).toHaveBeenCalledWith(expect.objectContaining({ id: reader }), "send_message", input);
  });

  it("shows a refused tool call on its line and tells the agent after the turn", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api, { onToolUse: () => "Card not added: a note named Plan exists" });
    const chat = store.addChat({ title: "A" });
    void store.send(chat, "go");
    const input = { title: "Plan", brief: "x" };
    runs[0].options.onEvent?.({ kind: "toolUse", id: "t", name: "mcp__tiddly__add_task", input });
    expect(store.getSnapshot()[0].messages[1].tools).toEqual(["Card not added: a note named Plan exists"]);
    runs[0].resolve({ text: "ok", providerSessionId: "s", costUsd: null, editedFiles: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runs[1].options.prompt).toBe("Card not added: a note named Plan exists");
  });

  it("queues messages for a busy chat and sends them together when its turn ends", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    const a = store.addChat({ title: "A" });
    const b = store.addChat({ title: "B" });
    void store.send("orchestrator", "plan");
    void store.send(a, "go");
    void store.send(b, "go");
    runs[1].options.onEvent?.({
      kind: "toolUse",
      id: "1",
      name: "send_message",
      input: { to: "Orchestrator", message: "a done" },
    });
    runs[2].options.onEvent?.({
      kind: "toolUse",
      id: "2",
      name: "send_message",
      input: { to: "Orchestrator", message: "b done" },
    });
    expect(runs).toHaveLength(3);
    runs[0].resolve(result("planned"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runs[3].options.prompt).toBe('Message from "A": a done\n\nMessage from "B": b done');
  });

  it("does not deliver to a chat that does not exist, or back to the sender", () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const a = store.addChat({ title: "A" });
    void store.send(a, "go");
    runs[0].options.onEvent?.({
      kind: "toolUse",
      id: "1",
      name: "send_message",
      input: { to: "Nobody", message: "hi" },
    });
    runs[0].options.onEvent?.({ kind: "toolUse", id: "2", name: "send_message", input: { to: "A", message: "me" } });
    expect(runs).toHaveLength(1);
    expect(store.getSnapshot()[0].messages[1].tools).toEqual([
      "Message to Nobody (no such chat)",
      "Message to A (no such chat)",
    ]);
  });

  it.each([
    ["Claude", "mcp__tiddly__open_chat"],
    ["Codex", "open_chat"],
  ])("opens and starts a chat when the orchestrator calls open_chat through %s", (_provider, name) => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator", provider: "codex" });
    void store.send("orchestrator", "Make me a reading list chat");
    runs[0].options.onEvent?.({
      kind: "toolUse",
      id: "t",
      name,
      input: { title: "Reading list", prompt: "Draft a reading list" },
    });
    const opened = store.getSnapshot()[1];
    expect(opened).toMatchObject({ kind: "chat", title: "Reading list", provider: "codex", open: true, running: true });
    expect(runs[1].options.prompt).toBe("Draft a reading list");
    expect(store.getSnapshot()[0].messages[1].tools).toEqual(["Opened chat Reading list"]);
  });

  it("opens the chat on the provider the orchestrator names, and ignores open_chat from other chats", () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    const other = store.addChat({ title: "Other" });
    void store.send("orchestrator", "go");
    void store.send(other, "go");
    runs[0].options.onEvent?.({
      kind: "toolUse",
      id: "t",
      name: "open_chat",
      input: { title: "Codex chat", prompt: "x", provider: "codex" },
    });
    runs[1].options.onEvent?.({ kind: "toolUse", id: "u", name: "open_chat", input: { title: "Nested", prompt: "x" } });
    expect(store.getSnapshot().map((chat) => [chat.title, chat.provider])).toEqual([
      ["Orchestrator", "claude"],
      ["Other", "claude"],
      ["Codex chat", "codex"],
    ]);
  });
});
