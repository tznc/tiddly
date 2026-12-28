import fs from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { ORG_CONFLICT_EVENT } from "../src/wiki/plugins/lib/org-conflict";

const ADAPTOR_TID = path.join(process.cwd(), "src/wiki/.generated/template/tiddlers/tauri-syncadaptor.tid");

function stripTidHeader(source: string): string {
  const blank = source.indexOf("\n\n");
  return blank === -1 ? source : source.slice(blank + 2);
}

type AdaptorClass = new (options: { wiki: unknown }) => AdaptorInstance;

type AdaptorInstance = {
  hasStatus: boolean;
  recipe: string;
  isLoggedIn: boolean;
  isReadOnly: boolean;
  isAnonymous: boolean;
  isReady(): boolean;
  isLoading(): boolean;
  getStatus(callback: (err: Error | null, ...rest: unknown[]) => void): void;
  getSkinnyTiddlers(callback: (err: Error | null, tiddlers?: unknown[]) => void): void;
  loadTiddler(title: string, callback: (err: Error | null, fields?: unknown) => void): void;
  saveTiddler(
    tiddler: { fields: Record<string, unknown> },
    callback: (err: Error | null, adaptorInfo?: unknown, revision?: string) => void,
  ): void;
  deleteTiddler(
    title: string,
    callback: (err: Error | null) => void,
    options?: { tiddlerInfo?: { adaptorInfo?: { bag?: string } } },
  ): void;
  getUpdatedTiddlers(
    syncer: { tiddlerInfo: Record<string, { revision?: string | null; changeCount?: number }> },
    callback: (err: Error | null, updates?: { modifications: string[]; deletions: string[] }) => void,
  ): void;
};

type MockBridge = {
  tw_get_status: ReturnType<typeof vi.fn>;
  tw_get_skinny_tiddlers: ReturnType<typeof vi.fn>;
  tw_get_tiddler: ReturnType<typeof vi.fn>;
  tw_put_tiddler: ReturnType<typeof vi.fn>;
  tw_delete_tiddler: ReturnType<typeof vi.fn>;
  tw_reload_wiki_store: ReturnType<typeof vi.fn>;
};

type WindowStub = {
  __TW_TAURI_BRIDGE__: MockBridge | undefined;
  parent: { __TW_TAURI_BRIDGE__: MockBridge | undefined };
  addEventListener: (type: string, listener: () => void) => void;
  __listeners: Record<string, Array<() => void>>;
};

function makeBridge(overrides: Partial<MockBridge> = {}): MockBridge {
  return {
    tw_get_status: vi.fn().mockResolvedValue({
      username: "local",
      anonymous: false,
      readOnly: false,
      space: { recipe: "default" },
      wikiRootPath: "/wiki",
    }),
    tw_get_skinny_tiddlers: vi.fn().mockResolvedValue([]),
    tw_get_tiddler: vi.fn().mockResolvedValue({ title: "Test", text: "body" }),
    tw_put_tiddler: vi.fn().mockResolvedValue({ bag: "default", revision: "1", savedPath: "/wiki/tiddlers/Test.tid" }),
    tw_delete_tiddler: vi.fn().mockResolvedValue(undefined),
    tw_reload_wiki_store: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

type SaveTransform = (title: string, fields: Record<string, string>, wiki: unknown) => Record<string, string> | null;

const stubHooks: Record<string, (tiddler: unknown, other: unknown) => unknown> = {};

function makeStubTw(saveTransforms: SaveTransform[] = []) {
  return {
    browser: true,
    hooks: {
      addHook(name: string, hook: (tiddler: unknown, other: unknown) => unknown) {
        stubHooks[name] = hook;
      },
    },
    modules: {
      forEachModuleOfType(moduleType: string, callback: (title: string, module: { transform: SaveTransform }) => void) {
        if (moduleType !== "tiddly-save-transform") return;
        saveTransforms.forEach((transform, index) => callback(`transform-${index}`, { transform }));
      },
    },
    utils: {
      each<T>(
        collection: Record<string, T> | T[] | null | undefined,
        callback: (value: T, key: string | number) => void,
      ) {
        if (!collection) return;
        if (Array.isArray(collection)) {
          collection.forEach((value, index) => callback(value, index));
        } else {
          Object.entries(collection).forEach(([key, value]) => callback(value, key));
        }
      },
      isDate(value: unknown): value is Date {
        return value instanceof Date;
      },
      stringifyDate(date: Date): string {
        return date.toISOString();
      },
      stringifyList(values: string[]): string {
        return values.join(" ");
      },
      Logger: class {
        setSaveBuffer(_buf: unknown) {}
        log(_msg: string, ..._args: unknown[]) {}
      },
    },
  };
}

function makeWindowStub(bridge: MockBridge | undefined): WindowStub {
  const listeners: Record<string, Array<() => void>> = {};
  return {
    __TW_TAURI_BRIDGE__: bridge,
    parent: { __TW_TAURI_BRIDGE__: bridge },
    addEventListener(type: string, listener: () => void) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(listener);
    },
    __listeners: listeners,
  };
}

let adaptorSource = "";

beforeAll(async () => {
  const raw = await fs.readFile(ADAPTOR_TID, "utf8");
  adaptorSource = stripTidHeader(raw);
});

function evalAdaptor(
  bridge: MockBridge,
  windowStub?: WindowStub,
  saveTransforms: SaveTransform[] = [],
  tw: object = {},
): AdaptorClass {
  const exports: Record<string, unknown> = {};
  const stubWindow = windowStub ?? makeWindowStub(bridge);
  const $tw = { ...makeStubTw(saveTransforms), ...tw };
  const runner = new Function("exports", "$tw", "window", "src", "eval(src);");
  runner(exports, $tw, stubWindow, adaptorSource);
  return exports.adaptorClass as AdaptorClass;
}

const stubWiki = { getTiddler: (_title: string) => undefined, getChangeCount: (_title: string) => 0 };

/* Checks the compiled syncadaptor's contracts in a sandbox with stub $tw, exports and bridge. */
describe("compiled syncadaptor module shape", () => {
  it("exports adaptorClass as a constructor — regression for esbuild CommonJS wrapping fix", () => {
    const AdaptorClass = evalAdaptor(makeBridge());
    expect(AdaptorClass).toBeTypeOf("function");
    expect(typeof AdaptorClass.prototype.getStatus).toBe("function");
    expect(typeof AdaptorClass.prototype.saveTiddler).toBe("function");
    expect(typeof AdaptorClass.prototype.loadTiddler).toBe("function");
    expect(typeof AdaptorClass.prototype.deleteTiddler).toBe("function");
    expect(typeof AdaptorClass.prototype.getSkinnyTiddlers).toBe("function");
    expect(typeof AdaptorClass.prototype.getUpdatedTiddlers).toBe("function");
  });
});

describe("syncadaptor getStatus", () => {
  it("calls tw_get_status, sets hasStatus, and isReady() flips to true", async () => {
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    expect(adaptor.isReady()).toBe(false);

    await new Promise<void>((resolve, reject) => {
      adaptor.getStatus((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    expect(bridge.tw_get_status).toHaveBeenCalledOnce();
    expect(adaptor.hasStatus).toBe(true);
    expect(adaptor.isReady()).toBe(true);
    expect(adaptor.isReadOnly).toBe(false);
    expect(adaptor.isAnonymous).toBe(false);
  });

  it("retries after 200 ms when bridge is not installed yet", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();

    const stubWindow = makeWindowStub(undefined);
    const exports: Record<string, unknown> = {};
    const $tw = makeStubTw();
    const runner = new Function("exports", "$tw", "window", "src", "eval(src);");
    runner(exports, $tw, stubWindow, adaptorSource);
    const AdaptorClass = exports.adaptorClass as AdaptorClass;
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    let resolved = false;
    adaptor.getStatus((err) => {
      if (!err) resolved = true;
    });

    expect(resolved).toBe(false);

    stubWindow.__TW_TAURI_BRIDGE__ = bridge;
    stubWindow.parent.__TW_TAURI_BRIDGE__ = bridge;

    await vi.advanceTimersByTimeAsync(200);
    await Promise.resolve();

    expect(resolved).toBe(true);
    expect(adaptor.hasStatus).toBe(true);

    vi.useRealTimers();
  });
});

describe("syncadaptor getSkinnyTiddlers", () => {
  it("returns tiddler list from bridge via callback", async () => {
    const skinny = [
      { title: "Note1", bag: "default" },
      { title: "Note2", bag: "default" },
    ];
    const bridge = makeBridge({ tw_get_skinny_tiddlers: vi.fn().mockResolvedValue(skinny) });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    const result = await new Promise<unknown[]>((resolve, reject) => {
      adaptor.getSkinnyTiddlers((err, tiddlers) => {
        if (err) reject(err);
        else resolve(tiddlers!);
      });
    });

    expect(result).toHaveLength(2);
    expect((result[0] as Record<string, string>).title).toBe("Note1");
  });
});

describe("syncadaptor loadTiddler", () => {
  it("returns full tiddler fields from bridge", async () => {
    const fields = { title: "MyNote", text: "body text", bag: "default" };
    const bridge = makeBridge({ tw_get_tiddler: vi.fn().mockResolvedValue(fields) });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    const result = await new Promise<unknown>((resolve, reject) => {
      adaptor.loadTiddler("MyNote", (err, tiddler) => {
        if (err) reject(err);
        else resolve(tiddler);
      });
    });

    expect(bridge.tw_get_tiddler).toHaveBeenCalledWith("MyNote");
    expect((result as Record<string, string>).text).toBe("body text");
  });
});

describe("syncadaptor saveTiddler", () => {
  it("queues normalised fields and resolves callback after debounced flush with revision", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    const tiddler = { fields: { title: "Test", text: "hello", tags: ["one", "two"] } };
    let settle: { adaptorInfo: unknown; revision?: string } | null = null;
    adaptor.saveTiddler(tiddler, (err, adaptorInfo, revision) => {
      if (err) throw err;
      settle = { adaptorInfo, revision };
    });

    expect(bridge.tw_put_tiddler).not.toHaveBeenCalled();
    expect(settle).toBeNull();
    await vi.advanceTimersByTimeAsync(800);
    await Promise.resolve();

    expect(bridge.tw_put_tiddler).toHaveBeenCalledOnce();
    const [calledTitle, calledFields] = bridge.tw_put_tiddler.mock.calls[0] as [string, Record<string, string>];
    expect(calledTitle).toBe("Test");
    expect(calledFields.text).toBe("hello");
    expect(calledFields.tags).toBe("one two");
    expect(settle).not.toBeNull();
    expect((settle!.adaptorInfo as { bag: string }).bag).toBe("default");
    expect(settle!.revision).toBe("1");
    vi.useRealTimers();
  });

  it("sends the fields a tiddly-save-transform module returns, and the original fields when it returns null", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const toMarkdown: SaveTransform = (title, fields) =>
      title === "Note" ? { ...fields, text: "**b**", type: "text/x-markdown" } : null;
    const AdaptorClass = evalAdaptor(bridge, undefined, [toMarkdown]);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    adaptor.saveTiddler({ fields: { title: "Note", text: "''b''" } }, () => {});
    adaptor.saveTiddler({ fields: { title: "Other", text: "''b''" } }, () => {});
    await vi.advanceTimersByTimeAsync(800);

    const saved = Object.fromEntries(bridge.tw_put_tiddler.mock.calls as [string, Record<string, string>][]);
    expect(saved.Note).toMatchObject({ text: "**b**", type: "text/x-markdown" });
    expect(saved.Other).toMatchObject({ text: "''b''" });
    vi.useRealTimers();
  });

  it("saves a note as it is when a tiddly-save-transform module throws, and goes on saving", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const failing: SaveTransform = (title) => {
      if (title === "Broken") throw new Error("widget failed");
      return null;
    };
    const AdaptorClass = evalAdaptor(bridge, undefined, [failing]);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;
    const done = vi.fn();

    adaptor.saveTiddler({ fields: { title: "Broken", text: "''b''" } }, done);
    adaptor.saveTiddler({ fields: { title: "Later", text: "x" } }, done);
    await vi.advanceTimersByTimeAsync(800);

    const saved = Object.fromEntries(bridge.tw_put_tiddler.mock.calls as [string, Record<string, string>][]);
    expect(saved.Broken).toMatchObject({ text: "''b''" });
    expect(saved.Later).toMatchObject({ text: "x" });
    expect(done).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("coalesces rapid saves per title and only flushes latest fields", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    adaptor.saveTiddler({ fields: { title: "Test", text: "v1" } }, (_err) => {});
    await vi.advanceTimersByTimeAsync(300);
    adaptor.saveTiddler({ fields: { title: "Test", text: "v2" } }, (_err) => {});
    await vi.advanceTimersByTimeAsync(799);
    expect(bridge.tw_put_tiddler).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await Promise.resolve();

    expect(bridge.tw_put_tiddler).toHaveBeenCalledTimes(1);
    const [, calledFields] = bridge.tw_put_tiddler.mock.calls[0] as [string, Record<string, string>];
    expect(calledFields.text).toBe("v2");
    vi.useRealTimers();
  });

  it("flushes multiple edited titles together", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    adaptor.saveTiddler({ fields: { title: "A", text: "1" } }, (_err) => {});
    adaptor.saveTiddler({ fields: { title: "B", text: "2" } }, (_err) => {});
    await vi.advanceTimersByTimeAsync(800);
    await Promise.resolve();

    expect(bridge.tw_put_tiddler).toHaveBeenCalledTimes(2);
    const savedTitles = bridge.tw_put_tiddler.mock.calls.map((args) => args[0]).sort();
    expect(savedTitles).toEqual(["A", "B"]);
    vi.useRealTimers();
  });

  it("retains failed flush entries and retries on next save", async () => {
    vi.useFakeTimers();
    const tw_put_tiddler = vi
      .fn()
      .mockRejectedValueOnce(new Error("disk failed"))
      .mockResolvedValue({ bag: "default", revision: "1", savedPath: "/wiki/tiddlers/Test.tid" });
    const bridge = makeBridge({ tw_put_tiddler });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    let firstError: Error | null = null;
    adaptor.saveTiddler({ fields: { title: "Test", text: "first" } }, (err) => {
      firstError = err;
    });
    await vi.advanceTimersByTimeAsync(800);
    await Promise.resolve();
    expect(tw_put_tiddler).toHaveBeenCalledTimes(1);
    expect(firstError).toBeInstanceOf(Error);

    let secondError: Error | null = null;
    adaptor.saveTiddler({ fields: { title: "Test", text: "second" } }, (err) => {
      secondError = err;
    });
    await vi.advanceTimersByTimeAsync(800);
    await Promise.resolve();
    expect(tw_put_tiddler).toHaveBeenCalledTimes(2);
    const [, fields] = tw_put_tiddler.mock.calls[1] as [string, Record<string, string>];
    expect(fields.text).toBe("second");
    expect(secondError).toBeNull();
    vi.useRealTimers();
  });

  it("skips a draft, but saves a note whose title only starts like one", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki });
    adaptor.saveTiddler({ fields: { title: "Draft of 'Plan' by local", "draft.of": "Plan" } }, () => {});
    adaptor.saveTiddler({ fields: { title: "Draft of my speech", text: "body" } }, () => {});
    await vi.advanceTimersByTimeAsync(1000);
    expect(bridge.tw_put_tiddler.mock.calls.map(([title]) => title)).toEqual(["Draft of my speech"]);
    vi.useRealTimers();
  });

  it("skips saving when isReadOnly", async () => {
    const bridge = makeBridge({
      tw_get_status: vi.fn().mockResolvedValue({
        username: "local",
        anonymous: false,
        readOnly: true,
        space: { recipe: "default" },
      }),
    });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    await new Promise<void>((resolve, reject) => {
      adaptor.getStatus((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    const tiddler = { fields: { title: "Test", text: "x" } };
    await new Promise<void>((resolve) => {
      adaptor.saveTiddler(tiddler, (err) => {
        expect(err).toBeNull();
        resolve();
      });
    });

    expect(bridge.tw_put_tiddler).not.toHaveBeenCalled();
  });
});

describe("syncadaptor saveTiddler of an Org note", () => {
  it("sends org-path only when no other note in the window has that file, so a clone gets its own", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const held = [{ fields: { "org-path": "sub/Trip.org" } }, "Trip"] as const;
    const wiki = { ...stubWiki, each: (callback: (tiddler: unknown, title: string) => void) => callback(...held) };
    const adaptor = new AdaptorClass({ wiki }) as AdaptorInstance;

    for (const title of ["Trip", "Copy of Trip"]) {
      adaptor.saveTiddler({ fields: { title, "org-path": "sub/Trip.org" } }, () => {});
    }
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();

    const sent = Object.fromEntries(bridge.tw_put_tiddler.mock.calls as [string, Record<string, string>][]);
    expect(sent.Trip["org-path"]).toBe("sub/Trip.org");
    expect(sent["Copy of Trip"]["org-path"]).toBeUndefined();
  });
});

describe("syncadaptor saveTiddler of a renamed note", () => {
  it("names the old title until the save succeeds, and never takes it from the note", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: { ...stubWiki, each: () => {} } }) as AdaptorInstance;
    const save = async (title: string) => {
      adaptor.saveTiddler({ fields: { title, "org-renamed-from": "Smuggled" } }, () => {});
      await vi.advanceTimersByTimeAsync(1000);
      const call = bridge.tw_put_tiddler.mock.calls.at(-1) as unknown as [string, Record<string, string>];
      return call[1]["org-renamed-from"];
    };
    const named = (title: string) => ({ fields: { title } });

    stubHooks["th-saving-tiddler"](named("Journey"), { fields: { "draft.of": "Trip" } });
    stubHooks["th-renaming-tiddler"](named("Voyage"), named("Journey"));

    expect(await save("Voyage")).toBe("Trip");
    expect(await save("Voyage")).toBeUndefined();
    expect(await save("Other")).toBeUndefined();
    vi.useRealTimers();
  });
});

describe("syncadaptor .org conflict", () => {
  it("tells the window which note changed outside and where the typed version went", async () => {
    vi.useFakeTimers();
    const conflict = { file: "Shared.conflict-1.org", text: "mine\n" };
    const bridge = makeBridge({
      tw_put_tiddler: vi.fn().mockResolvedValue({ bag: "default", revision: "2", savedPath: "/w", conflict }),
    });
    const windowStub = { ...makeWindowStub(bridge), dispatchEvent: vi.fn() };
    const adaptor = new (evalAdaptor(bridge, windowStub))({ wiki: stubWiki });

    adaptor.saveTiddler({ fields: { title: "Shared", text: "mine\n" } }, () => {});
    await vi.runAllTimersAsync();

    expect(windowStub.dispatchEvent).toHaveBeenCalledOnce();
    const event = windowStub.dispatchEvent.mock.calls[0][0] as CustomEvent;
    expect(event.type).toBe(ORG_CONFLICT_EVENT);
    expect(event.detail).toEqual({ title: "Shared", ...conflict });
    vi.useRealTimers();
  });
});

describe("syncadaptor deleteTiddler", () => {
  it("calls tw_delete_tiddler when adaptorInfo bag is present", async () => {
    vi.useFakeTimers();
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    adaptor.saveTiddler({ fields: { title: "Pending", text: "x" } }, (_err) => {});

    await new Promise<void>((resolve) => {
      adaptor.deleteTiddler(
        "ToDelete",
        (err) => {
          expect(err).toBeNull();
          resolve();
        },
        { tiddlerInfo: { adaptorInfo: { bag: "default" } } },
      );
    });

    expect(bridge.tw_put_tiddler).toHaveBeenCalledWith("Pending", expect.any(Object));
    expect(bridge.tw_delete_tiddler).toHaveBeenCalledWith("ToDelete");
    vi.useRealTimers();
  });

  it("skips delete when tiddlerInfo exists but bag is absent (TiddlyWeb parity)", async () => {
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    await new Promise<void>((resolve) => {
      adaptor.deleteTiddler(
        "NeverOnServer",
        (err) => {
          expect(err).toBeNull();
          resolve();
        },
        { tiddlerInfo: { adaptorInfo: {} } },
      );
    });

    expect(bridge.tw_delete_tiddler).not.toHaveBeenCalled();
  });
});

describe("syncadaptor unload flush", () => {
  it("attempts immediate flush on unload when there are pending edits", async () => {
    const bridge = makeBridge();
    const win = makeWindowStub(bridge);
    const AdaptorClass = evalAdaptor(bridge, win);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    adaptor.saveTiddler({ fields: { title: "U", text: "pending" } }, (_err) => {});
    expect(bridge.tw_put_tiddler).not.toHaveBeenCalled();

    const unloadHandlers = win.__listeners.unload ?? [];
    for (const handler of unloadHandlers) {
      handler();
    }
    await Promise.resolve();

    expect(bridge.tw_put_tiddler).toHaveBeenCalledWith("U", expect.any(Object));
  });
});

describe("syncadaptor isLoading", () => {
  it("holds until every saved tiddler of the first sync is in the wiki", async () => {
    const bridge = makeBridge({
      tw_get_skinny_tiddlers: vi.fn().mockResolvedValue([{ title: "A", revision: "1" }]),
      tw_get_tiddler: vi.fn().mockResolvedValue({ title: "A", text: "a" }),
    });
    const adaptor = new (evalAdaptor(bridge))({ wiki: { getChangeCount: () => 0, getTiddler: () => undefined } });
    expect(adaptor.isLoading()).toBe(true);
    await new Promise<void>((resolve) => adaptor.getUpdatedTiddlers({ tiddlerInfo: {} }, () => resolve()));
    expect(adaptor.isLoading()).toBe(true);
    await new Promise<void>((resolve) => adaptor.loadTiddler("A", () => resolve()));
    expect(adaptor.isLoading()).toBe(false);
  });

  it("does not wait for an app that is not there", () => {
    const adaptor = new (evalAdaptor(makeBridge(), makeWindowStub(undefined)))({ wiki: {} });
    expect(adaptor.isLoading()).toBe(false);
  });
});

describe("syncadaptor getUpdatedTiddlers", () => {
  it("reports modifications when incoming revision differs from syncer state", async () => {
    const skinny = [
      { title: "Unchanged", revision: "5" },
      { title: "Changed", revision: "9" },
      { title: "New", revision: "1" },
    ];
    const bridge = makeBridge({ tw_get_skinny_tiddlers: vi.fn().mockResolvedValue(skinny) });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    const syncer = {
      tiddlerInfo: {
        Unchanged: { revision: "5" },
        Changed: { revision: "3" },
        Deleted: { revision: "2" },
      },
    };

    const updates = await new Promise<{ modifications: string[]; deletions: string[] }>((resolve, reject) => {
      adaptor.getUpdatedTiddlers(syncer, (err, updates) => {
        if (err) reject(err);
        else resolve(updates!);
      });
    });

    expect(updates.modifications).toContain("Changed");
    expect(updates.modifications).toContain("New");
    expect(updates.modifications).not.toContain("Unchanged");
    expect(updates.deletions).toContain("Deleted");
    expect(updates.deletions).not.toContain("Unchanged");
  });

  it("prefetches modified tiddlers so later loads finish without IPC before the next macrotask", async () => {
    const skinny = [
      { title: "A", revision: "1" },
      { title: "B", revision: "1" },
    ];
    const bridge = makeBridge({
      tw_get_skinny_tiddlers: vi.fn().mockResolvedValue(skinny),
      tw_get_tiddler: vi.fn((title: string) => Promise.resolve({ title, text: `${title} body` })),
    });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    await new Promise<void>((resolve, reject) => {
      adaptor.getUpdatedTiddlers({ tiddlerInfo: {} }, (err) => (err ? reject(err) : resolve()));
    });
    expect(bridge.tw_get_tiddler).toHaveBeenCalledTimes(2);

    const loaded: unknown[] = [];
    let macrotaskRan = false;
    setTimeout(() => {
      macrotaskRan = true;
    }, 0);
    const loadNext = (titles: string[], done: () => void) => {
      const [title, ...rest] = titles;
      if (!title) return done();
      adaptor.loadTiddler(title, (err, fields) => {
        if (err) throw err;
        loaded.push({ fields, macrotaskRan });
        loadNext(rest, done);
      });
    };
    await new Promise<void>((resolve) => loadNext(["A", "B"], resolve));

    expect(loaded).toEqual([
      { fields: { title: "A", text: "A body" }, macrotaskRan: false },
      { fields: { title: "B", text: "B body" }, macrotaskRan: false },
    ]);
    expect(bridge.tw_get_tiddler).toHaveBeenCalledTimes(2);
  });

  it("uses each prefetched tiddler once, then loads from the bridge again", async () => {
    const bridge = makeBridge({
      tw_get_skinny_tiddlers: vi.fn().mockResolvedValue([{ title: "A", revision: "1" }]),
      tw_get_tiddler: vi.fn((title: string) => Promise.resolve({ title, text: "body" })),
    });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;
    await new Promise<void>((resolve, reject) => {
      adaptor.getUpdatedTiddlers({ tiddlerInfo: {} }, (err) => (err ? reject(err) : resolve()));
    });
    const load = () =>
      new Promise((resolve, reject) => adaptor.loadTiddler("A", (err, f) => (err ? reject(err) : resolve(f))));

    await load();
    await load();

    expect(bridge.tw_get_tiddler).toHaveBeenCalledTimes(2);
  });

  it("still reports updates when a prefetch fails, and loads that tiddler from the bridge later", async () => {
    const tw_get_tiddler = vi
      .fn()
      .mockRejectedValueOnce(new Error("gone"))
      .mockResolvedValue({ title: "A", text: "body" });
    const bridge = makeBridge({
      tw_get_skinny_tiddlers: vi.fn().mockResolvedValue([{ title: "A", revision: "1" }]),
      tw_get_tiddler,
    });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;

    const updates = await new Promise<{ modifications: string[] }>((resolve, reject) => {
      adaptor.getUpdatedTiddlers({ tiddlerInfo: {} }, (err, u) => (err ? reject(err) : resolve(u!)));
    });
    const fields = await new Promise((resolve, reject) =>
      adaptor.loadTiddler("A", (err, f) => (err ? reject(err) : resolve(f))),
    );

    expect(updates.modifications).toEqual(["A"]);
    expect(fields).toEqual({ title: "A", text: "body" });
    expect(tw_get_tiddler).toHaveBeenCalledTimes(2);
  });

  it("does not load a prefetched copy over an edit or delete made in the window since", async () => {
    const changeCounts: Record<string, number> = { Edited: 1, Untouched: 1, Unsaved: 2 };
    const titles = Object.keys(changeCounts);
    const bridge = makeBridge({
      tw_get_skinny_tiddlers: vi.fn().mockResolvedValue(titles.map((title) => ({ title, revision: "2" }))),
      tw_get_tiddler: vi.fn((title: string) => Promise.resolve({ title, text: "from disk" })),
    });
    const AdaptorClass = evalAdaptor(bridge);
    const wiki = { ...stubWiki, getChangeCount: (title: string) => changeCounts[title] ?? 0 };
    const adaptor = new AdaptorClass({ wiki }) as AdaptorInstance;
    const tiddlerInfo = Object.fromEntries(titles.map((title) => [title, { revision: "1", changeCount: 1 }]));
    await new Promise((resolve) => adaptor.getStatus(resolve));
    await new Promise<void>((resolve, reject) => {
      adaptor.getUpdatedTiddlers({ tiddlerInfo }, (err) => (err ? reject(err) : resolve()));
    });

    changeCounts.Edited = 2;

    const load = (title: string) =>
      new Promise((resolve, reject) => adaptor.loadTiddler(title, (err, f) => (err ? reject(err) : resolve(f))));
    expect(await load("Edited")).toBeUndefined();
    expect(await load("Unsaved")).toBeUndefined();
    expect(await load("Untouched")).toEqual({ title: "Untouched", text: "from disk" });
    expect(bridge.tw_get_tiddler).toHaveBeenCalledTimes(titles.length);
  });

  it("syncs again when a sync is asked for while it fetches the notes, or when it fails", async () => {
    const bridge = makeBridge({
      tw_get_skinny_tiddlers: vi.fn().mockResolvedValue([{ title: "A", revision: "1" }]),
    });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;
    const syncer = { tiddlerInfo: {}, forceSyncFromServer: true, syncFromServer: vi.fn() };
    const syncThatForgetsRequests = () =>
      new Promise<void>((resolve) => {
        adaptor.getUpdatedTiddlers(syncer, (err) => {
          if (!err) syncer.forceSyncFromServer = false;
          resolve();
        });
      });

    await syncThatForgetsRequests();
    expect(syncer.syncFromServer).not.toHaveBeenCalled();

    bridge.tw_get_tiddler.mockImplementation((title: string) => {
      syncer.forceSyncFromServer = true;
      return Promise.resolve({ title, text: "body" });
    });
    await syncThatForgetsRequests();
    expect(syncer.syncFromServer).toHaveBeenCalledTimes(1);

    syncer.forceSyncFromServer = true;
    bridge.tw_get_skinny_tiddlers.mockRejectedValueOnce(new Error("busy"));
    await syncThatForgetsRequests();
    expect(syncer.forceSyncFromServer).toBe(true);
  });

  it("loads the other wiki's note over an unsaved edit after a switch to that wiki", async () => {
    const bridge = makeBridge({
      tw_get_skinny_tiddlers: vi.fn().mockResolvedValue([{ title: "Plan", revision: "2" }]),
      tw_get_tiddler: vi.fn().mockResolvedValue({ title: "Plan", text: "from the other wiki" }),
    });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: { ...stubWiki, getChangeCount: () => 2 } }) as AdaptorInstance;
    const tiddlerInfo = { Plan: { revision: "1", changeCount: 1 } };
    const syncAndLoad = async () => {
      await new Promise<void>((resolve, reject) => {
        adaptor.getUpdatedTiddlers({ tiddlerInfo }, (err) => (err ? reject(err) : resolve()));
      });
      return new Promise((resolve, reject) =>
        adaptor.loadTiddler("Plan", (err, f) => (err ? reject(err) : resolve(f))),
      );
    };

    await new Promise((resolve) => adaptor.getStatus(resolve));
    expect(await syncAndLoad()).toBeUndefined();
    bridge.tw_get_status.mockResolvedValue({ wikiRootPath: "/wiki/other" });
    expect(await syncAndLoad()).toEqual({ title: "Plan", text: "from the other wiki" });
  });

  it("pauses a long run of prefetched loads so the window can handle input", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const titles = ["A", "B", "C", "D"];
    const bridge = makeBridge({
      tw_get_skinny_tiddlers: vi.fn().mockResolvedValue(titles.map((title) => ({ title, revision: "1" }))),
      tw_get_tiddler: vi.fn((title: string) => Promise.resolve({ title, text: "body" })),
    });
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;
    await new Promise<void>((resolve, reject) => {
      adaptor.getUpdatedTiddlers({ tiddlerInfo: {} }, (err) => (err ? reject(err) : resolve()));
    });

    const loadedBeforeInput: string[] = [];
    let inputHandled = false;
    setTimeout(() => {
      inputHandled = true;
    }, 0);
    for (const title of titles) {
      await new Promise<void>((resolve) => adaptor.loadTiddler(title, () => resolve()));
      if (!inputHandled) loadedBeforeInput.push(title);
      vi.setSystemTime(Date.now() + 30);
    }
    vi.useRealTimers();

    expect(loadedBeforeInput).toEqual(["A", "B"]);
  });

  it("reports a draft as deleted only after a switch to another wiki", async () => {
    const live: Record<string, { fields: Record<string, unknown> }> = {
      "Draft of 'Plan' by local": { fields: { title: "Draft of 'Plan' by local", "draft.of": "Plan" } },
      Plan: { fields: { title: "Plan" } },
    };
    const bridge = makeBridge();
    const AdaptorClass = evalAdaptor(bridge);
    const adaptor = new AdaptorClass({ wiki: { getTiddler: (title: string) => live[title] } });
    const tiddlerInfo = {
      "Draft of 'Plan' by local": { revision: null },
      "Draft of 'Closed' by local": { revision: null },
      Plan: { revision: "2" },
    };
    const deletions = () =>
      new Promise<string[]>((resolve, reject) => {
        adaptor.getUpdatedTiddlers({ tiddlerInfo }, (err, updates) =>
          err ? reject(err) : resolve(updates!.deletions),
        );
      });

    await new Promise((resolve) => adaptor.getStatus(resolve));
    expect(await deletions()).toEqual(["Draft of 'Closed' by local", "Plan"]);
    bridge.tw_get_status.mockResolvedValue({ wikiRootPath: "/wiki/alpha" });
    expect(await deletions()).toEqual(Object.keys(tiddlerInfo));
    expect(await deletions()).toEqual(["Draft of 'Closed' by local", "Plan"]);
  });
});

describe("syncadaptor in a window for one note", () => {
  it("neither reads nor writes which notes are open in the wiki", async () => {
    const skinny = [{ title: "$:/StoryList", revision: "9" }];
    const bridge = makeBridge({ tw_get_skinny_tiddlers: vi.fn().mockResolvedValue(skinny) });
    const windowStub = makeWindowStub(bridge);
    Object.assign(windowStub.parent, { __TIDDLY_NOTE__: "Ana" });
    const AdaptorClass = evalAdaptor(bridge, windowStub);
    const adaptor = new AdaptorClass({ wiki: stubWiki }) as AdaptorInstance;
    const updates = await new Promise((resolve, reject) => {
      adaptor.getUpdatedTiddlers(
        { tiddlerInfo: { "$:/StoryList": { revision: "3" }, "$:/HistoryList": { revision: "3" } } },
        (err, result) => (err ? reject(err) : resolve(result)),
      );
    });
    expect(updates).toEqual({ modifications: [], deletions: [] });

    const saved = vi.fn();
    adaptor.saveTiddler({ fields: { title: "$:/StoryList", list: ["Ana"] } }, saved);
    expect(saved).toHaveBeenCalledWith(null, { bag: "default" }, null);
  });
});

describe("tauri-syncadaptor, a note saved differently from what was sent", () => {
  async function save(editMeanwhile: Record<string, string> = {}, isUnloaded = false) {
    vi.useFakeTimers();
    const bridge = makeBridge({
      tw_put_tiddler: vi.fn().mockResolvedValue({
        bag: "default",
        revision: "2",
        savedPath: "/wiki/tiddlers/Task.org",
        fields: { title: "Task", text: "saved", tags: "home urgent", revision: "2" },
      }),
      tw_get_status: vi.fn().mockRejectedValue(new Error("offline")),
      tw_get_tiddler: vi.fn().mockResolvedValue({ title: "Task", text: "typed" }),
    });
    let changeCount = 1;
    let note = { fields: { title: "Task", text: "typed", tags: "home", gone: "x" } as Record<string, string> };
    const addTiddler = vi.fn((tiddler: typeof note) => void (note = tiddler));
    const storeTiddler = vi.fn((fields: Record<string, string>) => void (note = { fields }));
    const Adaptor = evalAdaptor(bridge, undefined, [], {
      syncer: { storeTiddler },
      Tiddler: class {
        constructor(public fields: Record<string, string>) {}
      },
    });
    const adaptor = new Adaptor({
      wiki: { getTiddler: () => note, getChangeCount: () => changeCount, addTiddler },
    });
    if (isUnloaded) await new Promise<void>((resolve) => adaptor.getStatus(() => resolve()));
    adaptor.saveTiddler(note, () => {});
    if (Object.keys(editMeanwhile).length) {
      note = { fields: { ...note.fields, ...editMeanwhile } };
      changeCount++;
    }
    await vi.advanceTimersByTimeAsync(800);
    vi.useRealTimers();
    return { note: note.fields, addTiddler, storeTiddler };
  }

  it("takes the saved fields without saving them again", async () => {
    const { note, addTiddler, storeTiddler } = await save();
    expect(note).toEqual({ title: "Task", text: "saved", tags: "home urgent", revision: "2" });
    expect(storeTiddler).toHaveBeenCalledOnce();
    expect(addTiddler).not.toHaveBeenCalled();
  });

  it("keeps what was changed during the save, and leaves it to be saved", async () => {
    const { note, storeTiddler } = await save({ tags: "home later", todo: "TODO" });
    expect(note).toEqual({ title: "Task", text: "saved", tags: "home later", todo: "TODO", revision: "2" });
    expect(storeTiddler).not.toHaveBeenCalled();
  });

  it("keeps what was changed while the note on disk was read first", async () => {
    const { note, storeTiddler } = await save({ tags: "home later" }, true);
    expect(note).toEqual({ title: "Task", text: "saved", tags: "home later", revision: "2" });
    expect(storeTiddler).not.toHaveBeenCalled();
  });

  it("keeps the revision it sent with a text typed during the save, which lacks the saved lines", async () => {
    const { note } = await save({ text: "typed more" });
    expect(note).toEqual({ title: "Task", text: "typed more", tags: "home urgent" });
  });
});
