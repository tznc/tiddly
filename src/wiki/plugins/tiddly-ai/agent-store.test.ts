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
    runs[0].resolve(result("Hi there"));
    await first;
    expect(chat()).toMatchObject({ running: false, providerSessionId: "s1" });
    expect(chat().messages[1].text).toBe("Hi there");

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

  it("reports the history when a turn starts, when it settles and when it is cleared", async () => {
    const { api, runs } = fakeApi();
    const seen: string[][] = [];
    const store = createAgentStore(api, {
      onHistoryChange: (chat) => seen.push(chat.messages.map((message) => message.text)),
    });
    const id = store.addChat({});
    const pending = store.send(id, "hi");
    expect(seen).toEqual([["hi", ""]]);
    runs[0].resolve(result("ok"));
    await pending;
    expect(seen.at(-1)).toEqual(["hi", "ok"]);
    store.clear(id);
    expect(seen.at(-1)).toEqual([]);
  });

  it.each(["stop", "clear", "setProvider"] as const)("%s drops the messages queued for the chat", async (action) => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    const a = store.addChat({ title: "A" });
    const first = store.send(a, "go");
    void store.send("orchestrator", "plan");
    runs[1].options.onEvent?.({ kind: "toolUse", id: "1", name: "send_message", input: { to: "A", message: "more" } });
    if (action === "setProvider") store.setProvider(a, "codex");
    else store[action](a);
    await first;
    expect(runs).toHaveLength(2);
    expect(store.getSnapshot()[1].running).toBe(false);
  });

  it("ignores sends while a run is in progress", () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({});
    void store.send(id, "one");
    void store.send(id, "two");
    expect(runs).toHaveLength(1);
  });

  it("switching provider starts a new session and keeps the transcript", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    const id = store.addChat({ provider: "claude" });
    const pending = store.send(id, "hi");
    runs[0].resolve(result("ok"));
    await pending;
    store.setProvider(id, "codex");
    expect(store.getSnapshot()[0]).toMatchObject({ provider: "codex", providerSessionId: undefined });
    expect(store.getSnapshot()[0].messages.map((message) => message.text)).toEqual(["hi", "ok"]);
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
      false,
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

  const tell = (run: PendingRun, to: string) =>
    run.options.onEvent?.({ kind: "toolUse", id: "m", name: "send_message", input: { to, message: "more?" } });

  it("pauses after 10 messages between chats until Continue or the user's next message", async () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    const a = store.addChat({ title: "A" });
    let next = 0;
    const pingPong = async () => {
      for (; next < runs.length && next < 50; next++) {
        const running = store.getSnapshot()[1].running;
        tell(runs[next], running ? "Orchestrator" : "A");
        runs[next].resolve(result("ok"));
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    void store.send("orchestrator", "go");
    await pingPong();
    expect(runs).toHaveLength(11);
    const paused = () => store.getSnapshot().filter((chat) => chat.paused);
    expect(paused()).toEqual([expect.objectContaining({ id: a, open: true })]);

    store.resume(a);
    expect(paused()).toEqual([]);
    expect(runs[11].options.prompt).toBe('Message from "Orchestrator": more?');
    await pingPong();
    expect(runs).toHaveLength(22);

    const held = paused()[0].id;
    void store.sendFromUser("orchestrator", "and now?");
    await pingPong();
    expect(runs.length).toBeGreaterThan(23);
    expect(paused().map((chat) => chat.id)).toContain(held);
    store.stop(held);
    expect(paused().map((chat) => chat.id)).not.toContain(held);
  });

  it("counts the first message of an opened chat", () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    void store.send("orchestrator", "go");
    for (let n = 1; n <= 11; n++)
      runs[0].options.onEvent?.({
        kind: "toolUse",
        id: `${n}`,
        name: "open_chat",
        input: { title: `C${n}`, prompt: "x" },
      });
    expect(runs).toHaveLength(11);
    expect(store.getSnapshot()[11]).toMatchObject({ title: "C11", paused: true, running: false });
  });
});
