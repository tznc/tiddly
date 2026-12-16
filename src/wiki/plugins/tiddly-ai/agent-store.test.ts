import { describe, expect, it, vi } from "vitest";

import { createAgentStore } from "./agent-store";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";

type PendingRun = { options: Omit<AiRunOptions, "cwd">; resolve: (result: AiRunResult) => void; reject: (error: Error) => void };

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

const result = (text: string, providerSessionId: string | null = "s1"): AiRunResult => ({ text, providerSessionId, costUsd: null, editedFiles: false });

describe("createAgentStore", () => {
  it("adds chats with a provider and notifies subscribers with new snapshots", () => {
    const { api } = fakeApi();
    const store = createAgentStore(api);
    const listener = vi.fn();
    store.subscribe(listener);
    const before = store.getSnapshot();
    const id = store.addChat({ provider: "codex" });
    expect(store.getSnapshot()).not.toBe(before);
    expect(store.getSnapshot()).toEqual([expect.objectContaining({ id, provider: "codex", messages: [], running: false, minimized: false })]);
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
    expect(store.getSnapshot()[0]).toMatchObject({ kind: "orchestrator", providerSessionId: "s0", messages: [{ text: "earlier" }] });
    store.deleteChat(id);
    expect(store.getSnapshot()).toHaveLength(1);

    const pending = store.send(id, "next");
    expect(runs[0].options.resumeSessionId).toBe("s0");
    runs[0].resolve(result("ok", "s0"));
    await pending;
    expect(onTurnComplete).toHaveBeenCalledWith(expect.objectContaining({ id, running: false, messages: expect.any(Array) }));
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

  it("offers chat tools to the orchestrator's runs only", () => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator" });
    const chat = store.addChat({});
    void store.send("orchestrator", "hi");
    void store.send(chat, "hi");
    expect(runs.map((run) => run.options.chatTools)).toEqual([true, false]);
  });

  it.each([
    ["Claude", "mcp__tiddly__open_chat"],
    ["Codex", "open_chat"],
  ])("opens and starts a chat when the orchestrator calls open_chat through %s", (_provider, name) => {
    const { api, runs } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ kind: "orchestrator", provider: "codex" });
    void store.send("orchestrator", "Make me a reading list chat");
    runs[0].options.onEvent?.({ kind: "toolUse", id: "t", name, input: { title: "Reading list", prompt: "Draft a reading list" } });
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
    runs[0].options.onEvent?.({ kind: "toolUse", id: "t", name: "open_chat", input: { title: "Codex chat", prompt: "x", provider: "codex" } });
    runs[1].options.onEvent?.({ kind: "toolUse", id: "u", name: "open_chat", input: { title: "Nested", prompt: "x" } });
    expect(store.getSnapshot().map((chat) => [chat.title, chat.provider])).toEqual([
      ["Orchestrator", "claude"],
      ["Other", "claude"],
      ["Codex chat", "codex"],
    ]);
  });
});
