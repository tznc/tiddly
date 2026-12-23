// The worker side of the web core: runs the wasm `WebCore` off the main thread
// (its sync calls block on XHR) and keeps the wiki folder in IndexedDB.
import type { WasmCore } from "./load-core";
import type { SavedWiki } from "./wiki-storage";

export type CoreRequest = { id: number; cmd: string; args: string };
export type CoreResponse = { id: number; result?: string; error?: string };

/** Commands that change the wiki folder (and, once it is saved to an
 * account, the sync outbox). */
const WRITES = new Set(["tw_put_tiddler", "tw_delete_tiddler"]);

/** What to keep after a successful command: writes change the folder and
 * outbox; sync commands can also pull tiddlers. */
const toSave = (core: WasmCore, cmd: string): SavedWiki | undefined =>
  WRITES.has(cmd) || (cmd.startsWith("sync_") && cmd !== "sync_status")
    ? { files: core.exportFiles?.(), db: core.exportDb?.() }
    : undefined;

/** The device keys in `after` that differ from `before`, as JSON; a removed key is null. */
const changedKeys = (before: string, after: string) => {
  const old = JSON.parse(before) as Record<string, string>;
  const now = JSON.parse(after) as Record<string, string>;
  const removed = Object.keys(old).filter((name) => !(name in now));
  return JSON.stringify({
    ...Object.fromEntries(Object.entries(now).filter(([name, value]) => old[name] !== value)),
    ...Object.fromEntries(removed.map((name) => [name, null])),
  });
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Not a core command: after Save to account, the worker keeps the unsaved
 * wiki's records under the account wiki's id (open-wiki.ts). */
const MOVE_TO_ACCOUNT = "web_move_to_account";

/** Not a core command: Delete wiki… removes the open wiki's records. */
const DELETE_WIKI = "web_delete_wiki";

/** Not a core command: another tab changed the device keys (core-worker.ts). */
export const RELOAD_KEYS = "web_reload_keys";

export const serveCore = (
  loadCore: () => Promise<WasmCore>,
  save: (saved: SavedWiki) => Promise<void>,
  moveTo: (wikiId: string) => Promise<void> = async () => {},
  loadKeys: () => Promise<string | undefined> = async () => undefined,
  remove: () => Promise<void> = async () => {},
) => {
  let core: Promise<WasmCore> | undefined;
  let deleted = false;
  /** The device keys as this tab last loaded or saved them. */
  let keys = "{}";
  const keysOf = (loaded: WasmCore) => loaded.exportSecrets?.() ?? "{}";

  const start = async () => {
    const loaded = await loadCore();
    keys = keysOf(loaded);
    return loaded;
  };

  /** Every tab shares the saved keys, so only the changes go there: a tab
   * must not write back a key that another tab removed. */
  const saveKeys = async (loaded: WasmCore) => {
    const now = keysOf(loaded);
    if (now === keys) return;
    await save({ secrets: changedKeys(keys, now) });
    keys = now;
  };

  const reloadKeys = async (loaded: WasmCore) => {
    const saved = await loadKeys();
    if (saved === undefined) return;
    // Only signing out removes a key. The core also holds the session and the
    // opened key in memory; signing out drops them.
    const left = JSON.parse(saved) as Record<string, string>;
    if (Object.keys(JSON.parse(keys)).some((name) => !(name in left))) loaded.invoke("sync_sign_out", "{}");
    loaded.importSecrets?.(saved);
    keys = keysOf(loaded);
  };

  const answer = async ({ id, cmd, args }: CoreRequest): Promise<CoreResponse> => {
    try {
      // A late save would bring the wiki's notes back.
      if (deleted) throw new Error("This wiki was deleted.");
      if (cmd === DELETE_WIKI) {
        await remove();
        deleted = true;
        return { id, result: "null" };
      }
      if (cmd === MOVE_TO_ACCOUNT) {
        await moveTo((JSON.parse(args) as { wikiId: string }).wikiId);
        return { id, result: "null" };
      }
      if (cmd === RELOAD_KEYS) {
        if (core) await reloadKeys(await core);
        return { id, result: "null" };
      }
      core ??= start();
      const loaded = await core;
      // Also remove keys that a sleeping tab has not heard about.
      if (cmd === "sync_sign_out") await reloadKeys(loaded);
      let result: string;
      try {
        result = loaded.invoke(cmd, args);
      } finally {
        // Setting up keys can fail after the server has them. The next command
        // saves again; an error here would hide the new recovery key.
        await saveKeys(loaded).catch((error) => {
          if (cmd === "sync_sign_out") throw error;
          console.error("[tiddly] could not save the device keys", error);
        });
      }
      const saved = toSave(loaded, cmd);
      if (saved) await save(saved).catch((error) => console.error("[tiddly] could not save the wiki", error));
      return { id, result };
    } catch (error) {
      return { id, error: message(error) };
    }
  };
  // One request at a time: a save must land before a later move, and the
  // core itself is synchronous anyway.
  let queue: Promise<unknown> = Promise.resolve();
  return (request: CoreRequest) => {
    const next = queue.then(() => answer(request));
    queue = next;
    return next;
  };
};
