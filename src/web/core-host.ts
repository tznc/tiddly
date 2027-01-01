// The worker side of the web core: runs the wasm `WebCore` off the main thread
// (its sync calls block on XHR) and keeps the wiki folder in IndexedDB.
import type { WasmCore } from "./load-core";
import type { Save } from "./wiki-storage";

export type CoreRequest = { id: number; cmd: string; args: string };
export type CoreResponse = {
  id: number;
  result?: string;
  error?: string;
  /** What happened to the wiki in this browser. "not-saved" comes with the
   * command's result and, in `error`, the reason. */
  wiki?: "saved" | "not-saved" | "not-opened";
};

/** Commands that change the wiki folder (and, once it is saved to an
 * account, the sync outbox). */
const WRITES = new Set(["tw_put_tiddler", "tw_delete_tiddler"]);

/** Commands from Settings > Plugins. An approval is only good with the key that signed it. */
const PLUGIN_CHOICES = new Set(["approve_plugin", "set_plugin_disabled"]);

type Part = "files" | "approval" | "db";

/** What to keep after a successful command: writes change the folder and
 * outbox; sync commands can also pull tiddlers. */
const changedBy = (cmd: string): Part[] => {
  if (PLUGIN_CHOICES.has(cmd)) return ["files", "approval", "db"];
  return WRITES.has(cmd) || (cmd.startsWith("sync_") && cmd !== "sync_status") ? ["files", "db"] : [];
};

/** `unsaved` holds what an earlier save could not write. */
const read = (core: WasmCore, part: Part, unsaved: Save): Save => {
  if (part === "files") {
    if (!core.takeChanges) return { files: core.exportFiles?.() };
    // The core forgets what it hands over, so the changes add up until a save lands.
    const changes = { ...unsaved.changes, ...(JSON.parse(core.takeChanges()) as Save["changes"]) };
    return { changes, all: () => core.exportFiles!() };
  }
  if (part === "approval") return { approval: core.exportApprovalKey?.() };
  return { db: core.exportDb?.() };
};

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

/** Not a core command: the wiki's files as `exportFiles` gives them, for a download. */
export const EXPORT_FILES = "web_export_files";

/** Not a core command: saves what the browser refused to save before. */
export const SAVE_AGAIN = "web_save_again";

const saveError = (error: unknown) =>
  (error as Error).name === "QuotaExceededError"
    ? "This browser has no space left."
    : "This browser could not save the wiki.";

export const serveCore = (
  loadCore: () => Promise<WasmCore>,
  save: (saved: Save) => Promise<void>,
  moveTo: (wikiId: string) => Promise<void> = async () => {},
  loadKeys: () => Promise<string | undefined> = async () => undefined,
  remove: () => Promise<void> = async () => {},
) => {
  let core: Promise<WasmCore> | undefined;
  let deleted = false;
  let unsaved: Save = {};
  /** Changed parts that are not in `unsaved` yet. */
  const unread = new Set<Part>();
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
        // Nothing is left to save, so the page can go without a warning.
        return { id, result: "null", wiki: "saved" };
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
      let loaded: WasmCore;
      try {
        loaded = await core;
      } catch (error) {
        return { id, error: message(error), wiki: "not-opened" };
      }
      if (cmd === EXPORT_FILES) return { id, result: loaded.exportFiles?.() };
      // Also remove keys that a sleeping tab has not heard about.
      if (cmd === "sync_sign_out") await reloadKeys(loaded);
      let result: string | undefined;
      try {
        if (cmd !== SAVE_AGAIN) result = loaded.invoke(cmd, args);
      } catch (error) {
        // Setting up keys can fail after the server has them.
        await saveKeys(loaded).catch((failure) => console.error("[tiddly] could not save the device keys", failure));
        throw error;
      }
      const changed = changedBy(cmd);
      if (!changed.length && cmd !== SAVE_AGAIN && keysOf(loaded) === keys) return { id, result };
      for (const part of changed) unread.add(part);
      try {
        await saveKeys(loaded);
        // Reading the wiki can fail too, so it counts as not saved.
        for (const part of unread) unsaved = { ...unsaved, ...read(loaded, part, unsaved) };
        unread.clear();
        await save(unsaved);
        unsaved = {};
        return { id, result, wiki: "saved" };
      } catch (error) {
        // The command worked. If it failed, TiddlyWiki would repeat it and
        // load no notes until then, and Save to account would run twice.
        console.error("[tiddly] could not save the wiki", error);
        if (cmd === "sync_sign_out") throw error;
        return { id, result, error: saveError(error), wiki: "not-saved" };
      }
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
