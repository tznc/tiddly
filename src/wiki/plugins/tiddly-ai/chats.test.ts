import { describe, expect, it, vi } from "vitest";

import { createAgentStore, type AgentStore } from "./agent-store";
import type { TiddlyAiApi } from "./client";
import { CHAT_PREFIX, restoreChats, saveChat } from "./chats";
import type { BoardWiki } from "./coordinator";
import { AGENT_TASK_TAG, HISTORY_LIMIT } from "./orchestrator";

class FakeTiddler {
  fields: Record<string, unknown>;
  constructor(...parts: Record<string, unknown>[]) {
    this.fields = Object.assign({}, ...parts);
  }
}

const fakeWiki = () => {
  const tiddlers = new Map<string, FakeTiddler>();
  const wiki: BoardWiki = {
    getTiddler: (title) => tiddlers.get(title),
    addTiddler: (tiddler) => tiddlers.set(String((tiddler as FakeTiddler).fields.title), tiddler as FakeTiddler),
    filterTiddlers: (filter) =>
      [...tiddlers.values()]
        .filter(({ fields }) =>
          filter.includes("prefix[") ? String(fields.title).startsWith(CHAT_PREFIX) : fields.tags === AGENT_TASK_TAG,
        )
        .map(({ fields }) => String(fields.title)),
  };
  const put = (title: string, fields: Record<string, unknown>) => wiki.addTiddler(new FakeTiddler({ title }, fields));
  return { wiki, tiddlers, put };
};

const open = ({ wiki, tiddlers }: ReturnType<typeof fakeWiki>) => {
  const api: TiddlyAiApi = {
    run: vi.fn(async ({ onEvent }) => {
      onEvent?.({ kind: "textDelta", text: "Answer" });
      return {
        text: "Answer",
        providerSessionId: "s1",
        costUsd: null,
        editedFiles: false,
      };
    }),
    complete: vi.fn(),
    status: vi.fn(),
  };
  const save = vi.fn(saveChat);
  const store: AgentStore = createAgentStore(api, {
    onHistoryChange: (chat) => save(wiki, FakeTiddler, chat),
    onDelete: (id) => tiddlers.delete(CHAT_PREFIX + id),
  });
  store.addChat({ kind: "orchestrator", title: "Orchestrator" });
  restoreChats(store, wiki);
  return { store, save };
};

const sides = (store: AgentStore) => store.getSnapshot().filter((chat) => chat.kind !== "orchestrator");

describe("saved chats", () => {
  it("come back after a reload, closed and in the order they were made", async () => {
    const page = fakeWiki();
    const before = open(page);
    const first = before.store.addChat({ title: "Hotels" });
    const second = before.store.addChat({});
    before.store.setProvider(second, "hosted");
    before.store.setModel(second, "some-model");
    await before.store.send(first, "Find hotels");
    expect(before.save.mock.calls.filter(([, , chat]) => chat.id === first)).toHaveLength(2);
    const saved = [...page.tiddlers].reverse();
    page.tiddlers.clear();
    saved.forEach(([title, tiddler]) => page.tiddlers.set(title, tiddler));

    const { store } = open(page);
    restoreChats(store, page.wiki);
    expect(sides(store)).toMatchObject([
      {
        id: first,
        title: "Hotels",
        open: false,
        running: false,
        providerSessionId: "s1",
      },
      { id: second, provider: "hosted", model: "some-model" },
    ]);
    expect(sides(store)[0].messages.map((message) => message.text)).toEqual(["Find hotels", "Answer"]);
  });

  it("are gone for good once deleted, also while a turn runs", async () => {
    const page = fakeWiki();
    const { store } = open(page);
    const id = store.addChat({ title: "Hotels" });
    const turn = store.send(id, "Find hotels");
    store.deleteChat(id);
    await turn;
    expect([...page.tiddlers.keys()]).toEqual([]);
  });

  it("skips damaged tiddlers and damaged messages", () => {
    const page = fakeWiki();
    const chat = {
      kind: "chat",
      title: "Good",
      provider: "codex",
      messages: [null, { role: "user", text: "hi" }],
    };
    const damaged = ["{", "null", JSON.stringify({ ...chat, title: 3 }), JSON.stringify({ ...chat, messages: "x" })];
    damaged.push(JSON.stringify({ ...chat, provider: "other" }), JSON.stringify({ ...chat, kind: "orchestrator" }));
    damaged.forEach((text, index) => page.put(`${CHAT_PREFIX}bad-${index}`, { text }));
    page.put(`${CHAT_PREFIX}good`, { text: JSON.stringify(chat) });

    const { store } = open(page);
    expect(sides(store)).toMatchObject([{ id: "good", messages: [{ role: "user", text: "hi", tools: [] }] }]);
  });

  it("keeps the newest messages only", () => {
    const page = fakeWiki();
    const { store, save } = open(page);
    const messages = Array.from({ length: HISTORY_LIMIT + 1 }, (_, n) => ({
      role: "user" as const,
      text: String(n),
      tools: [],
    }));
    const id = store.addChat({ messages });
    save(page.wiki, FakeTiddler, sides(store)[0]);
    expect(JSON.parse(String(page.tiddlers.get(CHAT_PREFIX + id)!.fields.text)).messages).toHaveLength(HISTORY_LIMIT);
  });

  it("restores a task chat only when its card waits on it or shows its result", async () => {
    const page = fakeWiki();
    const before = open(page);
    const ids: Record<string, string> = {};
    for (const status of ["needs-input", "done", "failed", "running", "todo", "archived", "none"]) {
      ids[status] = before.store.addChat({ kind: "task", title: status });
      await before.store.send(ids[status], "Go");
      if (status === "none") continue;
      page.put(status, {
        tags: AGENT_TASK_TAG,
        "agent-chat": ids[status],
        "agent-status": status === "archived" ? "done" : status,
        ...(status === "archived" ? { "agent-archived": "yes" } : {}),
      });
    }

    const { store } = open(page);
    expect(sides(store).map((chat) => chat.title)).toEqual(["needs-input", "done", "failed"]);
  });
});
