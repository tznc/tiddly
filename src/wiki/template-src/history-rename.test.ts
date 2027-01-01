import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { historyMoved, installHistoryRename } from "./history-rename";
import { installLeaveWiki } from "./leave-wiki";

type Hook = (next: { fields: Record<string, unknown> }, old: { fields: Record<string, unknown> }) => unknown;

const setup = (titles: string[]) => {
  const hooks: Record<string, Hook> = {};
  const notes = new Set(titles);
  const syncer = {
    numTasksInProgress: 0,
    tiddlerInfo: Object.fromEntries(titles.map((title) => [title, {}])) as Record<string, unknown>,
  };
  const history_rename = vi.fn(async (_from: string, _to: string) => {});
  installHistoryRename({ __TW_TAURI_BRIDGE__: { history_rename } } as unknown as Window, {
    hooks: { addHook: (name: string, hook: Hook) => void (hooks[name] = hook) },
    wiki: { tiddlerExists: (title) => notes.has(title) },
    syncer,
  });
  const rename = (from: string, to: string) => {
    const next = { fields: { title: to } };
    expect(hooks["th-renaming-tiddler"](next, { fields: { title: from } })).toBe(next);
    notes.delete(from);
    notes.add(to);
  };
  return { hooks, notes, syncer, history_rename, rename };
};

describe("history follows a rename", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("moves the versions only after the old title is deleted on disk", async () => {
    const { syncer, history_rename, rename } = setup(["Recipe"]);
    rename("Recipe", "Soup");
    await vi.advanceTimersByTimeAsync(2000);
    expect(history_rename).not.toHaveBeenCalled();

    delete syncer.tiddlerInfo.Recipe;
    await vi.advanceTimersByTimeAsync(200);
    await historyMoved();
    expect(history_rename).toHaveBeenCalledExactlyOnceWith("Recipe", "Soup");
  });

  it("keeps two quick renames in order, and waits for a save that is under way", async () => {
    const { syncer, history_rename, rename } = setup(["A"]);
    syncer.numTasksInProgress = 1;
    rename("A", "B");
    rename("B", "C");
    delete syncer.tiddlerInfo.A;
    await vi.advanceTimersByTimeAsync(500);
    expect(history_rename).not.toHaveBeenCalled();

    syncer.numTasksInProgress = 0;
    await vi.advanceTimersByTimeAsync(500);
    expect(history_rename.mock.calls).toEqual([
      ["A", "B"],
      ["B", "C"],
    ]);
  });

  it("follows a draft saved under a new title, and nothing else that is saved", async () => {
    const { hooks, syncer, history_rename } = setup(["Old"]);
    const save = (of: string, title: string) =>
      hooks["th-saving-tiddler"]({ fields: { title } }, { fields: { "draft.of": of } });
    save("Old", "Old");
    save("Never saved", "Named");
    syncer.tiddlerInfo = {};
    save("Old", "New");
    await vi.advanceTimersByTimeAsync(200);
    expect(history_rename.mock.calls).toEqual([["Old", "New"]]);
  });

  it("leaves the versions alone when the delete never happens", async () => {
    const { history_rename, rename } = setup(["Recipe"]);
    rename("Recipe", "Soup");
    await vi.advanceTimersByTimeAsync(60_000);
    await historyMoved();
    expect(history_rename).not.toHaveBeenCalled();
  });

  it("holds a change of wiki until the versions have moved", async () => {
    const { syncer, history_rename, rename } = setup(["Recipe"]);
    const change = vi.fn(async () => expect(history_rename).toHaveBeenCalled());
    const leave = installLeaveWiki(new EventTarget() as Window, () => ({
      wiki: { filterTiddlers: () => [], getTiddler: () => undefined },
      syncadaptor: { hasStatus: true, written: 0, flush: async () => {} },
      throttleInterval: 1,
      isDirty: () => false,
      processTaskQueue: () => {},
    }));
    rename("Recipe", "Soup");
    const left = leave(change);
    await vi.advanceTimersByTimeAsync(300);
    expect(change).not.toHaveBeenCalled();
    delete syncer.tiddlerInfo.Recipe;
    await vi.advanceTimersByTimeAsync(300);
    await left;
    expect(change).toHaveBeenCalledOnce();
  });
});
