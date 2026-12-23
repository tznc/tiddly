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

/** Not a core command: Delete wiki… removes the open wiki's records. */
const DELETE_WIKI = "web_delete_wiki";

export const serveCore = (
  loadCore: () => Promise<WasmCore>,
  save: (saved: SavedWiki) => Promise<void>,
  moveTo: (wikiId: string) => Promise<void> = async () => {},
  remove: () => Promise<void> = async () => {},
) => {
  let core: Promise<WasmCore> | undefined;
  let deleted = false;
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
      core ??= loadCore();
      const loaded = await core;
      const result = loaded.invoke(cmd, args);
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
