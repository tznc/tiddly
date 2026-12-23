// The worker side of the web core: runs the wasm `WebCore` off the main thread
// (its sync calls block on XHR) and keeps the wiki folder in IndexedDB.
import type { WasmCore } from "./load-core";
import type { SavedWiki } from "./wiki-storage";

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

/** What to keep after a successful command: writes change the folder and
 * outbox; sync commands can also change the device keys and pull tiddlers. */
const toSave = (core: WasmCore, cmd: string): SavedWiki | undefined => {
  if (WRITES.has(cmd)) return { files: core.exportFiles?.(), db: core.exportDb?.() };
  if (cmd.startsWith("sync_") && cmd !== "sync_status") {
    return {
      files: core.exportFiles?.(),
      secrets: core.exportSecrets?.(),
      db: core.exportDb?.(),
    };
  }
  return undefined;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Not a core command: after Save to account, the worker keeps the unsaved
 * wiki's records under the account wiki's id (open-wiki.ts). */
const MOVE_TO_ACCOUNT = "web_move_to_account";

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
  save: (saved: SavedWiki) => Promise<void>,
  moveTo: (wikiId: string) => Promise<void> = async () => {},
) => {
  let core: Promise<WasmCore> | undefined;
  let unsaved: SavedWiki = {};
  const answer = async ({ id, cmd, args }: CoreRequest): Promise<CoreResponse> => {
    try {
      if (cmd === MOVE_TO_ACCOUNT) {
        await moveTo((JSON.parse(args) as { wikiId: string }).wikiId);
        return { id, result: "null" };
      }
      core ??= loadCore();
      let loaded: WasmCore;
      try {
        loaded = await core;
      } catch (error) {
        return { id, error: message(error), wiki: "not-opened" };
      }
      if (cmd === EXPORT_FILES) return { id, result: loaded.exportFiles?.() };
      const result = cmd === SAVE_AGAIN ? undefined : loaded.invoke(cmd, args);
      const saved = toSave(loaded, cmd);
      if (!saved && cmd !== SAVE_AGAIN) return { id, result };
      unsaved = { ...unsaved, ...saved };
      try {
        await save(unsaved);
        unsaved = {};
        return { id, result, wiki: "saved" };
      } catch (error) {
        // The command worked. If it failed, TiddlyWiki would repeat it and
        // load no notes until then, and Save to account would run twice.
        console.error("[tiddly] could not save the wiki", error);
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
