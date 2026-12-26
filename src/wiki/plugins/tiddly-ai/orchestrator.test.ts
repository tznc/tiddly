import { describe, expect, it } from "vitest";

import { createAgentStore, type AgentChat } from "./agent-store";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";
import {
  AGENT_MEMORY_TAG,
  AGENT_TASK_TAG,
  HISTORY_LIMIT,
  ORCHESTRATOR_HISTORY_TITLE,
  ORCHESTRATOR_PROVIDER_TITLE,
  followProvider,
  loadOrchestrator,
  orchestratorChat,
  orchestratorPrompt,
  saveOrchestrator,
  type WikiLike,
} from "./orchestrator";

class FakeTiddler {
  fields: Record<string, unknown>;
  constructor(...parts: Record<string, unknown>[]) {
    this.fields = Object.assign({}, ...parts);
  }
}

const fakeWiki = () => {
  const store = new Map<string, FakeTiddler>();
  const wiki: WikiLike = {
    getTiddler: (title) => store.get(title),
    addTiddler: (tiddler) => store.set(String((tiddler as FakeTiddler).fields.title), tiddler as FakeTiddler),
  };
  return { wiki, store, Tiddler: FakeTiddler };
};

const chat = (overrides: Partial<AgentChat> = {}): AgentChat => ({
  id: "orchestrator",
  kind: "orchestrator",
  title: "Orchestrator",
  provider: "claude",
  messages: [{ role: "user", text: "hi", tools: [] }],
  providerSessionId: "s1",
  running: false,
  minimized: false,
  open: false,
  ...overrides,
});

describe("orchestrator history", () => {
  it("round-trips the transcript, provider and session through a JSON tiddler", () => {
    const { wiki, store, Tiddler } = fakeWiki();
    saveOrchestrator(wiki, Tiddler, chat({ provider: "codex" }));
    const saved = store.get(ORCHESTRATOR_HISTORY_TITLE)!.fields;
    expect(saved.type).toBe("application/json");
    expect(loadOrchestrator(wiki)).toEqual({
      provider: "codex",
      providerSessionId: "s1",
      messages: [{ role: "user", text: "hi", tools: [] }],
    });
  });

  it("keeps only the newest messages", () => {
    const { wiki, Tiddler } = fakeWiki();
    const messages = Array.from({ length: HISTORY_LIMIT + 5 }, (_, i) => ({
      role: "user" as const,
      text: String(i),
      tools: [],
    }));
    saveOrchestrator(wiki, Tiddler, chat({ messages }));
    const loaded = loadOrchestrator(wiki)!;
    expect(loaded.messages).toHaveLength(HISTORY_LIMIT);
    expect(loaded.messages[0].text).toBe("5");
  });

  it("keeps only well-formed messages of a damaged history", () => {
    const { wiki, store, Tiddler } = fakeWiki();
    const messages = [null, "text", { role: "system", text: "x" }, { role: "user" }, { role: "user", text: "hi" }];
    const text = JSON.stringify({ messages: [...messages, { role: "assistant", text: "yo", tools: [1, "Edit A"] }] });
    store.set(ORCHESTRATOR_HISTORY_TITLE, new Tiddler({ title: ORCHESTRATOR_HISTORY_TITLE, text }));
    expect(loadOrchestrator(wiki)!.messages).toEqual([
      { role: "user", text: "hi", tools: [] },
      { role: "assistant", text: "yo", tools: ["Edit A"] },
    ]);
  });

  it("returns null for missing or corrupt history", () => {
    const { wiki, store, Tiddler } = fakeWiki();
    expect(loadOrchestrator(wiki)).toBeNull();
    store.set(ORCHESTRATOR_HISTORY_TITLE, new Tiddler({ title: ORCHESTRATOR_HISTORY_TITLE, text: "{oops" }));
    expect(loadOrchestrator(wiki)).toBeNull();
  });
});

describe("orchestratorChat", () => {
  it("uses the provider from settings, defaulting to Claude", () => {
    const { wiki, store, Tiddler } = fakeWiki();
    expect(orchestratorChat(wiki)).toEqual({ kind: "orchestrator", title: "Orchestrator", provider: "claude" });
    store.set(ORCHESTRATOR_PROVIDER_TITLE, new Tiddler({ title: ORCHESTRATOR_PROVIDER_TITLE, text: "codex\n" }));
    expect(orchestratorChat(wiki).provider).toBe("codex");
  });

  it("keeps the saved session only when the provider has not changed", () => {
    const { wiki, store, Tiddler } = fakeWiki();
    saveOrchestrator(wiki, Tiddler, chat({ provider: "claude" }));
    expect(orchestratorChat(wiki)).toMatchObject({
      provider: "claude",
      providerSessionId: "s1",
      messages: [{ text: "hi" }],
    });
    store.set(ORCHESTRATOR_PROVIDER_TITLE, new Tiddler({ title: ORCHESTRATOR_PROVIDER_TITLE, text: "codex" }));
    expect(orchestratorChat(wiki)).toMatchObject({
      provider: "codex",
      providerSessionId: undefined,
      messages: [{ text: "hi" }],
    });
  });
});

describe("followProvider", () => {
  it("keeps the question and the earlier answer when the provider changes during a turn", async () => {
    const { wiki, store: tiddlers, Tiddler } = fakeWiki();
    const api: TiddlyAiApi = {
      run: ({ prompt, signal, onEvent }: Omit<AiRunOptions, "cwd">) =>
        new Promise<AiRunResult>((resolve, reject) => {
          if (prompt === "first") resolve({ text: "one", providerSessionId: "s1", costUsd: null, editedFiles: false });
          else onEvent?.({ kind: "textDelta", text: "half" });
          signal?.addEventListener("abort", () => reject(new Error("AI run cancelled")));
        }),
      complete: async () => "",
      status: async () => ({ available: true, version: null, error: null }),
    };
    const save = (entry: AgentChat) => saveOrchestrator(wiki, Tiddler, entry);
    const store = createAgentStore(api, { onTurnComplete: save, onHistoryChange: save });
    store.addChat(orchestratorChat(wiki));
    await store.send("orchestrator", "first");
    const second = store.send("orchestrator", "second");
    tiddlers.set(ORCHESTRATOR_PROVIDER_TITLE, new Tiddler({ title: ORCHESTRATOR_PROVIDER_TITLE, text: "codex" }));
    followProvider(store, wiki);
    await second;
    const expected = [
      { role: "user", text: "first", tools: [] },
      { role: "assistant", text: "one", tools: [] },
      { role: "user", text: "second", tools: [] },
      { role: "assistant", text: "half", tools: [], error: "AI run cancelled" },
    ];
    expect(store.getSnapshot()[0]).toMatchObject({ provider: "codex", providerSessionId: undefined, running: false });
    expect(store.getSnapshot()[0].messages).toEqual(expected);
    expect(loadOrchestrator(wiki)).toMatchObject({ provider: "codex", messages: expected });
  });
});

describe("orchestratorPrompt", () => {
  it("explains memory tiddlers and task cards", () => {
    const prompt = orchestratorPrompt();
    expect(prompt).toContain(AGENT_MEMORY_TAG);
    expect(prompt).toContain(AGENT_TASK_TAG);
    expect(prompt).toContain("agent-status: todo");
  });

  it("tells the orchestrator to open chats with the open_chat tool", () => {
    expect(orchestratorPrompt()).toContain("open_chat");
  });
});
