import { describe, expect, it } from "vitest";

import type { AgentChat } from "./agent-store";
import {
  AGENT_MEMORY_TAG,
  AGENT_TASK_TAG,
  HISTORY_LIMIT,
  ORCHESTRATOR_HISTORY_TITLE,
  ORCHESTRATOR_PROVIDER_TITLE,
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

describe("orchestratorPrompt", () => {
  it("explains memory tiddlers and task cards", () => {
    const prompt = orchestratorPrompt({ enabled: false, supported: true });
    expect(prompt).toContain(AGENT_MEMORY_TAG);
    expect(prompt).toContain(AGENT_TASK_TAG);
    expect(prompt).toContain("agent-status: todo");
  });

  it("tells the orchestrator to open chats with the open_chat tool", () => {
    expect(orchestratorPrompt({ enabled: false, supported: true })).toContain("open_chat");
  });
});
