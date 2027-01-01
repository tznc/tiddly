import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Unsaved } from "../src/wiki/plugins/lib/notice";
import { SAVE_NOW_EVENT } from "../src/wiki/plugins/lib/save-now";
import { installLeaveWiki } from "../src/wiki/template-src/leave-wiki";

const require = createRequire(import.meta.url);
const ADAPTOR_TID = "src/wiki/.generated/template/tiddlers/tauri-syncadaptor.tid";

let $tw: any;

beforeAll(async () => {
  $tw = require("tiddlywiki").TiddlyWiki();
  $tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => $tw.boot.boot(resolve));
});

const loadSyncerOnFakeClock = () => {
  const exports: any = {};
  new Function("exports", "$tw", readFileSync(require.resolve("tiddlywiki/core/modules/syncer.js"), "utf8"))(
    exports,
    $tw,
  );
  return exports.Syncer;
};

afterEach(() => vi.useRealTimers());

const start = async (put?: (title: string) => Promise<unknown>) => {
  vi.useFakeTimers();
  const puts: string[] = [];
  let unsaved: string[] = [];
  const bridge = {
    tw_get_status: async () => ({ username: "local", space: { recipe: "default" } }),
    tw_get_skinny_tiddlers: async () => [],
    tw_get_tiddler: async () => ({}),
    tw_delete_tiddler: vi.fn(async (_title: string) => {}),
    tw_put_tiddler: async (title: string, _fields: unknown) => {
      puts.push(title);
      await put?.(title);
      return { bag: "default", revision: "1", savedPath: title };
    },
  };
  const unload: (() => void)[] = [];
  const win = {
    __TW_TAURI_BRIDGE__: bridge,
    parent: {},
    addEventListener: (type: string, run: () => void) => type === "pagehide" && unload.push(run),
    dispatchEvent: ({ detail }: CustomEvent<Unsaved>) => (unsaved = detail.map(([title]) => title)),
  };
  const source = readFileSync(ADAPTOR_TID, "utf8");
  const exports: any = {};
  const tw: any = { browser: true, utils: $tw.utils, modules: $tw.modules };
  new Function("exports", "$tw", "window", "src", "eval(src);")(
    exports,
    tw,
    win,
    source.slice(source.indexOf("\n\n") + 2),
  );
  const wiki = new $tw.Wiki();
  wiki.addTiddler($tw.wiki.getTiddler("$:/config/SyncFilter"));
  const adaptor = new exports.adaptorClass({ wiki });
  const syncer = new (loadSyncerOnFakeClock())({ wiki, syncadaptor: adaptor, logging: false, disableUI: true });
  tw.syncer = syncer;
  await vi.advanceTimersByTimeAsync(100);
  const change = async (titles: string[], text = "x") => {
    for (const title of titles) wiki.addTiddler({ title, text });
    syncer.processTaskQueue();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { adaptor, bridge, change, puts, syncer, unload: () => unload[0](), unsaved: () => unsaved, wiki };
};

const notes = (count: number) => Array.from({ length: count }, (_, i) => `Note ${i}`);

/** @vitest-environment node (boots real TiddlyWiki, and runs its syncer under fake timers and dates) */
describe("many changed notes", () => {
  it("are written after one pause, not one pause each", async () => {
    const { change, puts, syncer } = await start();
    await change(notes(200));
    expect(puts).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(puts).toHaveLength(200);
    expect(new Set(puts).size).toBe(200);
    expect(syncer.isDirty()).toBe(false);
  });

  it("are deleted and saved together without a pause each", async () => {
    const { bridge, change, puts, syncer, wiki } = await start();
    await change(notes(100));
    await vi.advanceTimersByTimeAsync(2000);
    for (const title of notes(100).slice(0, 50)) wiki.deleteTiddler(title);
    await change(notes(100).slice(50), "y");
    await vi.advanceTimersByTimeAsync(1000);
    expect(puts).toHaveLength(150);
    expect(bridge.tw_delete_tiddler).toHaveBeenCalledTimes(50);
    expect(syncer.isDirty()).toBe(false);
  });

  it("keep the pause for state tiddlers", async () => {
    const { change, puts } = await start();
    await change(["A"]);
    await change(["$:/StoryList"]);
    await vi.advanceTimersByTimeAsync(800);
    expect(puts).toEqual(["A"]);
    await vi.advanceTimersByTimeAsync(800);
    expect(puts).toEqual(["A", "$:/StoryList"]);
  });

  it("wait once more behind a state tiddler, as one typed in after opening a note does", async () => {
    const { change, puts } = await start();
    await change(["$:/StoryList", "Note"]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(puts).toEqual(["$:/StoryList"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(puts).toEqual(["$:/StoryList", "Note"]);
  });

  it("are all still written when one save fails while the next is queued", async () => {
    let fail = true;
    const { change, puts, syncer } = await start(async (title) => {
      if (title === "Note 0" && fail) throw new Error("disk full");
    });
    await change(notes(5));
    await vi.advanceTimersByTimeAsync(2000);
    fail = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(new Set(puts).size).toBe(5);
    expect(syncer.isDirty()).toBe(false);
  });

  it("are not stranded by a save that is still under way when the next one is due", async () => {
    let release = () => {};
    const { adaptor, change, puts } = await start((title) =>
      title === "Slow" ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve(),
    );
    adaptor.saveTiddler({ fields: { title: "Slow" } }, () => {});
    await change(["A", "B"]);
    await vi.advanceTimersByTimeAsync(2000);
    release();
    await vi.advanceTimersByTimeAsync(2000);
    expect(puts).toEqual(["Slow", "A", "B"]);
  });

  it("are flushed when the page goes between two of them", async () => {
    const { change, puts, unload } = await start();
    await change(["A", "B"]);
    vi.advanceTimersByTime(800);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(puts).toEqual(["A"]);
    unload();
    expect(puts).toEqual(["A", "B"]);
  });
});

describe("saves that fail", () => {
  const full = new Set<string>();
  const put = async (title: string) => {
    if (full.has(title)) throw new Error("disk full");
  };
  const retry = () => vi.advanceTimersByTimeAsync(12_000);
  beforeEach(() => full.clear());

  it("are reported until that note is written, not another one", async () => {
    const { change, puts, unsaved } = await start(put);
    full.add("B");
    await change(["A", "B"]);
    await retry();
    await change(["A"], "y");
    await retry();
    expect(unsaved()).toEqual(["B"]);
    full.clear();
    await retry();
    expect(unsaved()).toEqual([]);
    expect(puts.at(-1)).toBe("B");
  });

  it("are reported for the list of open notes, which holds back the notes behind it", async () => {
    const { change, puts, unsaved } = await start(put);
    full.add("$:/StoryList");
    await change(["$:/StoryList", "Note"]);
    await retry();
    expect(unsaved()).toEqual(["$:/StoryList"]);
    expect(puts).not.toContain("Note");
  });

  it.each(["new", "saved"])("are forgotten when the %s note is deleted", async (age) => {
    const { change, unsaved, wiki } = await start(put);
    if (age === "saved") await change(["A"]);
    await retry();
    full.add("A");
    await change(["A"], "y");
    await retry();
    expect(unsaved()).toEqual(["A"]);
    wiki.deleteTiddler("A");
    await retry();
    expect(unsaved()).toEqual([]);
  });

  it("include a delete that the disk refused", async () => {
    const { bridge, change, unsaved, wiki } = await start();
    await change(["A"]);
    await retry();
    bridge.tw_delete_tiddler.mockRejectedValueOnce("Permission denied");
    wiki.deleteTiddler("A");
    await vi.advanceTimersByTimeAsync(100);
    expect(unsaved()).toEqual(["A"]);
    await retry();
    expect(unsaved()).toEqual([]);
  });
});

describe("typing in one note", () => {
  it("writes it as often as before", async () => {
    const { change, puts } = await start();
    for (let key = 0; key < 100; key++) {
      await change(["Note"], "a".repeat(key + 1));
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(puts).toHaveLength(7);
  });
});

describe("leaving a wiki with many unsaved notes", () => {
  const slowSyncer = (saves: number, msPerSave: number) => {
    const syncadaptor = { hasStatus: true, flush: async () => {} };
    const began = Date.now();
    const done = () => Math.min(saves, Math.floor((Date.now() - began) / msPerSave));
    return {
      syncadaptor,
      wiki: {
        filterTiddlers: () => [],
        getTiddler: () => undefined,
        tiddlerExists: () => true,
        getChangeCount: () => 1,
      },
      tiddlerInfo: {},
      getSyncedTiddlers: () => Array.from({ length: saves - done() }, (_, index) => `N${index}`),
      throttleInterval: 1000,
      processTaskQueue: () => {},
      isDirty: () => done() < saves,
    };
  };
  const restlessSyncer = () => {
    const syncer = slowSyncer(1, Number.POSITIVE_INFINITY);
    return { ...syncer, isDirty: () => true };
  };
  const leave = async (saves: number, msPerSave: number, syncer = slowSyncer(saves, msPerSave)) => {
    vi.useFakeTimers();
    const change = vi.fn(async () => {});
    const left = installLeaveWiki(
      new EventTarget() as Window,
      () => syncer,
    )(change).then(
      () => "left",
      (error: Error) => error.message,
    );
    await vi.advanceTimersByTimeAsync(60_000);
    return Promise.race([left, "still waiting"]);
  };

  it("goes on past the time limit while notes are still being saved", async () => {
    expect(await leave(30, 1000)).toBe("left");
  });

  it("goes on while a few large notes are written slowly", async () => {
    expect(await leave(3, 8000)).toBe("left");
  });

  it("gives up on a note that changes faster than it is written", async () => {
    vi.useFakeTimers();
    expect(await leave(1, 1, restlessSyncer())).toContain("Saving takes too long.");
  });

  it("still gives up when nothing more is saved", async () => {
    expect(await leave(1, 120_000)).toContain("Saving takes too long.");
  });

  it("include the words typed while they were being saved", async () => {
    const { change, puts, syncer, wiki } = await start();
    const win = new EventTarget() as Window;
    let typed = "";
    win.addEventListener(SAVE_NOW_EVENT, () => {
      if (typed) wiki.addTiddler({ title: "Typed", text: typed });
      typed = "";
    });
    await change(notes(50));
    const left = installLeaveWiki(win, () => syncer)(async () => typed);
    typed = "last words";
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await left).toBe("");
    expect(puts.at(-1)).toBe("Typed");
  });
});
