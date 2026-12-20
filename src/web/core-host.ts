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
  if (WRITES.has(cmd))
    return { files: core.exportFiles?.(), db: core.exportDb?.() };
  if (cmd.startsWith("sync_") && cmd !== "sync_status") {
    return {
      files: core.exportFiles?.(),
      secrets: core.exportSecrets?.(),
      db: core.exportDb?.(),
    };
  }
  return undefined;
};

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const serveCore = (
  loadCore: () => Promise<WasmCore>,
  save: (saved: SavedWiki) => Promise<void>,
) => {
  let core: Promise<WasmCore> | undefined;
  return async ({ id, cmd, args }: CoreRequest): Promise<CoreResponse> => {
    try {
      core ??= loadCore();
      const loaded = await core;
      const result = loaded.invoke(cmd, args);
      const saved = toSave(loaded, cmd);
      if (saved)
        await save(saved).catch((error) =>
          console.error("[tiddly] could not save the wiki", error),
        );
      return { id, result };
    } catch (error) {
      return { id, error: message(error) };
    }
  };
};
