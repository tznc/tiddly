import { describe, expect, it, vi } from "vitest";
import { RELOAD_KEYS, serveCore } from "./core-host";
import type { Save, SavedWiki } from "./wiki-storage";

const DB = new Uint8Array([1, 2, 3]);

const core = (answer: (cmd: string) => string = () => "null") => ({
  invoke: vi.fn((cmd: string, _args: string) => answer(cmd)),
  exportFiles: vi.fn(() => '{"tiddlers/A.tid":"x"}'),
  exportSecrets: vi.fn(() => '{"device-key":"AAEC"}'),
  exportApprovalKey: vi.fn(() => '{"plugin-approval":"AwQF"}'),
  exportDb: vi.fn(() => DB),
});

describe("serveCore", () => {
  it("answers a request with the core's JSON result", async () => {
    const wiki = core(() => '{"ok":1}');
    const handle = serveCore(async () => wiki, vi.fn());
    await expect(handle({ id: 7, cmd: "tw_get_status", args: "{}" })).resolves.toEqual({
      id: 7,
      result: '{"ok":1}',
    });
    expect(wiki.invoke).toHaveBeenCalledWith("tw_get_status", "{}");
  });

  it("answers a refusal with its message", async () => {
    const handle = serveCore(
      async () =>
        core(() => {
          throw new Error("nope");
        }),
      vi.fn(),
    );
    await expect(handle({ id: 1, cmd: "x", args: "{}" })).resolves.toEqual({
      id: 1,
      error: "nope",
    });
  });

  it("saves the wiki folder after a write, not after a read", async () => {
    const save = vi.fn(async () => {});
    const handle = serveCore(async () => core(), save);
    await handle({ id: 1, cmd: "tw_get_tiddler", args: "{}" });
    expect(save).not.toHaveBeenCalled();
    await handle({ id: 2, cmd: "tw_put_tiddler", args: "{}" });
    await handle({ id: 3, cmd: "tw_delete_tiddler", args: "{}" });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledWith({
      files: '{"tiddlers/A.tid":"x"}',
      db: DB,
    });
  });

  it("says when the browser did not save a change, and saves it later", async () => {
    const save = vi.fn(async (_saved: object) => {});
    save.mockRejectedValueOnce(new DOMException("full", "QuotaExceededError")).mockRejectedValueOnce(new Error("x"));
    const handle = serveCore(async () => core(), save);
    const run = (cmd: string) => handle({ id: 1, cmd, args: "{}" });
    const failed = { id: 1, result: "null", error: "This browser has no space left.", wiki: "not-saved" };
    await expect(run("sync_enable")).resolves.toEqual(failed);
    await expect(run("tw_put_tiddler")).resolves.toEqual({ ...failed, error: "This browser could not save the wiki." });
    const files = '{"tiddlers/A.tid":"x"}';
    await expect(run("web_export_files")).resolves.toEqual({ id: 1, result: files });
    await expect(run("web_save_again")).resolves.toEqual({ id: 1, wiki: "saved" });
    expect(save).toHaveBeenLastCalledWith({ files, db: DB });
  });

  it("saves only the changed files, and keeps them until a save lands", async () => {
    const save = vi.fn(async (_saved: Save) => {});
    save.mockRejectedValueOnce(new Error("x"));
    const takeChanges = vi
      .fn()
      .mockReturnValueOnce('{"tiddlers/A.tid":"1","tiddlers/B.tid":"1"}')
      .mockReturnValueOnce('{"tiddlers/A.tid":null}')
      .mockReturnValueOnce("{}");
    const handle = serveCore(async () => ({ ...core(), takeChanges }), save);
    for (const id of [1, 2, 3]) await handle({ id, cmd: "tw_put_tiddler", args: "{}" });
    expect(save.mock.calls.map(([saved]) => saved.changes)).toEqual([
      { "tiddlers/A.tid": "1", "tiddlers/B.tid": "1" },
      { "tiddlers/A.tid": null, "tiddlers/B.tid": "1" },
      {},
    ]);
    expect(save.mock.calls[2][0].all?.()).toBe('{"tiddlers/A.tid":"x"}');
  });

  it("says when the wiki's files could not be read, and saves them later", async () => {
    const save = vi.fn(async (_saved: object) => {});
    const wiki = core();
    wiki.exportFiles.mockImplementationOnce(() => {
      throw new Error("stream did not contain valid UTF-8");
    });
    const handle = serveCore(async () => wiki, save);
    await expect(handle({ id: 1, cmd: "tw_put_tiddler", args: "{}" })).resolves.toEqual({
      id: 1,
      result: "null",
      error: "This browser could not save the wiki.",
      wiki: "not-saved",
    });
    expect(save).not.toHaveBeenCalled();
    await expect(handle({ id: 2, cmd: "web_save_again", args: "{}" })).resolves.toEqual({ id: 2, wiki: "saved" });
    expect(save.mock.calls).toEqual([[{ files: '{"tiddlers/A.tid":"x"}', db: DB }]]);
  });

  it("says when the wiki did not open, and saves nothing over it", async () => {
    const save = vi.fn();
    const handle = serveCore(async () => Promise.reject(new Error("not JSON")), save);
    const failed = { id: 1, error: "not JSON", wiki: "not-opened" };
    await expect(handle({ id: 1, cmd: "get_shared_app_state", args: "{}" })).resolves.toEqual(failed);
    await expect(handle({ id: 1, cmd: "tw_put_tiddler", args: "{}" })).resolves.toEqual(failed);
    expect(save).not.toHaveBeenCalled();
  });

  it("loads the core once", async () => {
    const load = vi.fn(async () => core());
    const handle = serveCore(load, vi.fn());
    await Promise.all([handle({ id: 1, cmd: "a", args: "{}" }), handle({ id: 2, cmd: "b", args: "{}" })]);
    expect(load).toHaveBeenCalledOnce();
  });

  it("saves the keys a sync command changed, so a saved wiki stays linked", async () => {
    const save = vi.fn(async () => {});
    const wiki = core();
    wiki.exportSecrets.mockReturnValueOnce("{}");
    const handle = serveCore(async () => wiki, save);
    await handle({ id: 1, cmd: "sync_enable", args: "{}" });
    expect(save).toHaveBeenCalledWith({ secrets: '{"device-key":"AAEC"}' });
    expect(save).toHaveBeenCalledWith({ files: '{"tiddlers/A.tid":"x"}', db: DB });
  });

  it("does not save keys that no command changed", async () => {
    const save = vi.fn(async (_saved: SavedWiki) => {});
    const handle = serveCore(async () => core(), save);
    for (const cmd of ["sync_set_auth", "sync_status", "sync_now"]) await handle({ id: 1, cmd, args: "{}" });
    expect(save.mock.calls.filter(([saved]) => "secrets" in saved)).toEqual([]);
  });

  it("saves keys made by a command that then failed", async () => {
    const save = vi.fn(async () => {});
    const wiki = core(() => {
      throw new Error("no answer");
    });
    wiki.exportSecrets.mockReturnValueOnce("{}");
    const handle = serveCore(async () => wiki, save);
    await expect(handle({ id: 1, cmd: "sync_setup_keys", args: "{}" })).resolves.toEqual({ id: 1, error: "no answer" });
    expect(save.mock.calls).toEqual([[{ secrets: '{"device-key":"AAEC"}' }]]);
  });

  it("still shows the recovery key when the new keys were not saved, and saves them with the next command", async () => {
    const wiki = core(() => '"RECOVERY-KEY"');
    wiki.exportSecrets.mockReturnValueOnce("{}");
    const save = vi.fn(async (_saved: object) => {}).mockRejectedValueOnce(new Error("storage is full"));
    const handle = serveCore(async () => wiki, save);
    const shown = { id: 1, result: '"RECOVERY-KEY"' };
    await expect(handle({ id: 1, cmd: "sync_setup_keys", args: "{}" })).resolves.toMatchObject({
      ...shown,
      wiki: "not-saved",
    });
    save.mockClear();
    await handle({ id: 2, cmd: "sync_status", args: "{}" });
    expect(save).toHaveBeenCalledWith({ secrets: '{"device-key":"AAEC"}' });
  });

  it("answers an error when signing out could not remove the keys from this browser", async () => {
    const wiki = core();
    wiki.exportSecrets.mockReturnValueOnce('{"device-key":"AAEC"}').mockReturnValue("{}");
    const save = async () => Promise.reject(new Error("storage is full"));
    const handle = serveCore(async () => wiki, save);
    const failed = { id: 1, error: "storage is full" };
    await expect(handle({ id: 1, cmd: "sync_sign_out", args: "{}" })).resolves.toEqual(failed);
  });

  it("saves the approval key with an approved plugin, never with the device keys", async () => {
    const save = vi.fn(async () => {});
    const handle = serveCore(async () => core(), save);
    await handle({ id: 1, cmd: "approve_plugin", args: "{}" });
    await handle({ id: 2, cmd: "set_plugin_disabled", args: "{}" });
    const saved = { files: '{"tiddlers/A.tid":"x"}', approval: '{"plugin-approval":"AwQF"}', db: DB };
    expect(save.mock.calls).toEqual([[saved], [saved]]);
  });

  it("does not save after a failed command", async () => {
    const save = vi.fn(async () => {});
    const handle = serveCore(
      async () =>
        core(() => {
          throw new Error("wiki_limit: no");
        }),
      save,
    );
    await handle({ id: 1, cmd: "sync_enable", args: "{}" });
    expect(save).not.toHaveBeenCalled();
  });

  it("moves the unsaved wiki to its account id without asking the core", async () => {
    const wiki = core();
    const moveTo = vi.fn(async () => {});
    const handle = serveCore(async () => wiki, vi.fn(), moveTo);
    await expect(handle({ id: 1, cmd: "web_move_to_account", args: '{"wikiId":"w-1"}' })).resolves.toEqual({
      id: 1,
      result: "null",
    });
    expect(moveTo).toHaveBeenCalledWith("w-1");
    expect(wiki.invoke).not.toHaveBeenCalled();
  });

  it("saves nothing more once the wiki is deleted, so its notes do not come back", async () => {
    const save = vi.fn(async () => {});
    const remove = vi.fn(async () => {});
    const handle = serveCore(async () => core(), save, undefined, undefined, remove);
    await expect(handle({ id: 1, cmd: "web_delete_wiki", args: "{}" })).resolves.toEqual({
      id: 1,
      result: "null",
      wiki: "saved",
    });
    await expect(handle({ id: 2, cmd: "tw_put_tiddler", args: "{}" })).resolves.toEqual({
      id: 2,
      error: "This wiki was deleted.",
    });
    expect(remove).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the wiki open when it could not be deleted", async () => {
    const save = vi.fn(async () => {});
    const handle = serveCore(
      async () => core(),
      save,
      undefined,
      undefined,
      async () => {
        throw new Error("storage is busy");
      },
    );
    await expect(handle({ id: 1, cmd: "web_delete_wiki", args: "{}" })).resolves.toEqual({
      id: 1,
      error: "storage is busy",
    });
    await handle({ id: 2, cmd: "tw_put_tiddler", args: "{}" });
    expect(save).toHaveBeenCalledOnce();
  });

  it("answers requests one at a time, so a move never races a save", async () => {
    const order: string[] = [];
    const save = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push("save");
    });
    const moveTo = vi.fn(async () => void order.push("move"));
    const handle = serveCore(async () => core(), save, moveTo);
    await Promise.all([
      handle({ id: 1, cmd: "tw_put_tiddler", args: "{}" }),
      handle({ id: 2, cmd: "web_move_to_account", args: '{"wikiId":"w-1"}' }),
    ]);
    expect(order).toEqual(["save", "move"]);
  });
});

describe("serveCore in two tabs", () => {
  type Keys = Record<string, string>;
  const MINE = "sync-user-ada";

  const browser = () => {
    let stored: Keys = {};
    const tabs: { reload: () => Promise<unknown>; online: boolean }[] = [];
    const openTab = () => {
      let keys: Keys = { ...stored };
      let signedIn = true;
      const run: Record<string, () => void> = {
        sync_setup_keys: () => (keys[MINE] = "AAEC"),
        sync_now: () => (keys["key-log-head-ada"] = `${Number(keys["key-log-head-ada"] ?? 0) + 1}`),
        sync_sign_out: () => {
          signedIn = false;
          delete keys[MINE];
        },
        pin: () => (keys["identity-pins-ada"] = "BB"),
      };
      const wasm = {
        invoke: (cmd: string) => {
          run[cmd]?.();
          return "null";
        },
        exportSecrets: () => JSON.stringify(keys),
        importSecrets: (json: string) => void (keys = JSON.parse(json)),
      };
      const tab = { online: true, reload: async (): Promise<unknown> => undefined };
      const handle = serveCore(
        async () => wasm,
        async ({ secrets }) => {
          if (!secrets) return;
          const merged = { ...stored, ...(JSON.parse(secrets) as Record<string, string | null>) };
          stored = Object.fromEntries(Object.entries(merged).filter((entry): entry is [string, string] => !!entry[1]));
          await Promise.all(tabs.filter((other) => other !== tab && other.online).map((other) => other.reload()));
        },
        undefined,
        async () => JSON.stringify(stored),
      );
      tab.reload = () => handle({ id: 0, cmd: RELOAD_KEYS, args: "{}" });
      tabs.push(tab);
      return {
        tab,
        do: (cmd: string) => handle({ id: 1, cmd, args: "{}" }),
        keys: () => keys,
        signedIn: () => signedIn,
      };
    };
    return { openTab, stored: () => stored };
  };

  const twoTabs = async () => {
    const shared = browser();
    const [a, b] = [shared.openTab(), shared.openTab()];
    await a.do("sync_set_auth");
    await b.do("sync_set_auth");
    return { a, b, stored: shared.stored };
  };

  it("keeps the keys one tab sets up, and gives them to the other", async () => {
    const { a, b, stored } = await twoTabs();
    await a.do("sync_setup_keys");
    await b.do("sync_set_auth");
    await b.do("sync_now");
    expect(stored()).toMatchObject({ [MINE]: "AAEC", "key-log-head-ada": "1" });
    expect(b.keys()[MINE]).toBe("AAEC");
  });

  it("does not bring the keys back after the other tab signs out", async () => {
    const { a, b, stored } = await twoTabs();
    await a.do("sync_setup_keys");
    await a.do("sync_sign_out");
    await b.do("sync_set_auth");
    await b.do("pin");
    expect(stored()).toEqual({ "identity-pins-ada": "BB" });
    expect(b.keys()[MINE]).toBeUndefined();
    expect(b.signedIn()).toBe(false);
  });

  it("signs out of keys the tab never heard about", async () => {
    const { a, b, stored } = await twoTabs();
    b.tab.online = false;
    await a.do("sync_setup_keys");
    await b.do("sync_sign_out");
    expect(stored()).toEqual({});
  });
});
