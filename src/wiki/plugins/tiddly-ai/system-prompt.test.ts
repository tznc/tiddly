import { afterEach, describe, expect, it } from "vitest";

import type { AgentChat } from "./agent-store";
import type { BoardWiki } from "./coordinator";
import { systemPrompt } from "./system-prompt";

const wikiWith = (notes: Record<string, Record<string, unknown>>, open = "Soup recipe"): BoardWiki => ({
  getTiddler: (title) => (notes[title] ? { fields: notes[title] } : undefined),
  addTiddler: () => {},
  filterTiddlers: (filter) => (filter.includes("$:/StoryList") && open ? [open] : []),
});

const chat = (provider: AgentChat["provider"], kind: AgentChat["kind"] = "chat") =>
  ({
    id: "c",
    title: "Chat",
    kind,
    provider,
    messages: [],
    running: false,
  }) as unknown as AgentChat;

const storage = (enabled: boolean, supported = true) => {
  Object.assign(window, {
    __TW_TAURI_BRIDGE__: {
      get_markdown_storage: async () => ({ enabled, supported }),
    },
  });
};

afterEach(() => Reflect.deleteProperty(window, "__TW_TAURI_BRIDGE__"));

const prompt = (provider: AgentChat["provider"], kind?: AgentChat["kind"], wiki = wikiWith({})) =>
  systemPrompt(chat(provider, kind), [], wiki);

describe("systemPrompt", () => {
  it("describes .tid files and task cards when Markdown storage is off", async () => {
    storage(false);
    const text = await prompt("claude", "orchestrator");
    expect(text).toContain("Each tiddler is a .tid file in tiddlers/");
    expect(text).toContain("tiddlers/<Task title>.tid");
  });

  it("describes .md files and their .meta when Markdown storage is on", async () => {
    storage(true);
    const text = await prompt("claude", "orchestrator");
    expect(text).toContain("<title>.md.meta");
    expect(text).toContain("Never add a .tid");
    expect(text).toContain("tiddlers/<Task title>.md.meta");
    expect(text).not.toContain("<Task title>.tid");
  });

  it("describes the Markdown layout of an Obsidian vault or Logseq graph", async () => {
    storage(false, false);
    const text = await prompt("codex", "orchestrator");
    expect(text).toContain("Obsidian");
    expect(text).toContain("pages/<Task title>.md");
    expect(text).not.toContain("Each tiddler is a .tid file");
  });

  it("gives a chat without file tools the open note's text, not file instructions", async () => {
    const text = await prompt("anthropic", "chat", wikiWith({ "Soup recipe": { text: "Two leeks." } }));
    expect(text).toContain("Two leeks.");
    expect(text).toContain("cannot read or change other notes");
    expect(text).not.toContain(".tid");
    expect(text).not.toContain("AgentMemory");
  });

  it("leaves system and binary tiddlers out of that text", async () => {
    const wiki = wikiWith({ "$:/secret": { text: "hidden" } }, "$:/secret");
    expect(await prompt("hosted", "chat", wiki)).not.toContain("hidden");
    const image = wikiWith({ Photo: { text: "iVBORw0KGgo", type: "image/png" } }, "Photo");
    expect(await prompt("openai", "chat", image)).not.toContain("iVBORw0KGgo");
  });
});
