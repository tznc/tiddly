// The worker side of the web core: runs the wasm `WebCore` off the main thread
// (its sync calls block on XHR) and keeps the wiki folder in IndexedDB.
import type { WasmCore } from "./load-core";

export type CoreRequest = { id: number; cmd: string; args: string };
export type CoreResponse = { id: number; result?: string; error?: string };

/** Commands that change the wiki folder. */
const WRITES = new Set(["tw_put_tiddler", "tw_delete_tiddler"]);

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const serveCore = (
  loadCore: () => Promise<WasmCore>,
  save: (files: string) => Promise<void>,
) => {
  let core: Promise<WasmCore> | undefined;
  return async ({ id, cmd, args }: CoreRequest): Promise<CoreResponse> => {
    try {
      core ??= loadCore();
      const loaded = await core;
      const result = loaded.invoke(cmd, args);
      const files = WRITES.has(cmd) ? loaded.exportFiles?.() : undefined;
      if (files)
        await save(files).catch((error) =>
          console.error("[tiddly] could not save the wiki", error),
        );
      return { id, result };
    } catch (error) {
      return { id, error: message(error) };
    }
  };
};
