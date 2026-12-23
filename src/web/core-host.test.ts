import { describe, expect, it, vi } from "vitest";
import { serveCore } from "./core-host";

const DB = new Uint8Array([1, 2, 3]);

const core = (answer: (cmd: string) => string = () => "null") => ({
  invoke: vi.fn((cmd: string, _args: string) => answer(cmd)),
  exportFiles: vi.fn(() => '{"tiddlers/A.tid":"x"}'),
  exportSecrets: vi.fn(() => '{"device-key":"AAEC"}'),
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
    expect(save).toHaveBeenLastCalledWith({ files, secrets: '{"device-key":"AAEC"}', db: DB });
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

  it("saves the keys too after a sync command, so a saved wiki stays linked", async () => {
    const save = vi.fn(async () => {});
    const handle = serveCore(async () => core(), save);
    await handle({ id: 1, cmd: "sync_enable", args: "{}" });
    expect(save).toHaveBeenCalledWith({
      files: '{"tiddlers/A.tid":"x"}',
      secrets: '{"device-key":"AAEC"}',
      db: DB,
    });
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
