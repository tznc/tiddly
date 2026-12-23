// The page side of the web core: sends commands to the worker (core-worker.ts)
// and resolves with its JSON answers.
import { type CoreRequest, type CoreResponse, EXPORT_FILES, SAVE_AGAIN } from "./core-host";
import { hideNotSaved, showNotOpened, showNotSaved } from "./keep-notes";
import { openedWiki } from "./open-wiki";
import type { WebCore } from "./tauri-shim";
import { loadSaved } from "./wiki-storage";

type WorkerLike = Pick<Worker, "postMessage" | "addEventListener">;

/** Whether the command saved a note, not one of TiddlyWiki's own `$:/` tiddlers. */
const isEdit = (cmd: string, args: string) =>
  cmd === "tw_put_tiddler" && !(JSON.parse(args) as { title: string }).title.startsWith("$:/");

export const connectWorkerCore = (
  worker: WorkerLike,
  savedFiles: () => Promise<string | undefined> = () => loadSaved(openedWiki.id)("files"),
): WebCore => {
  let nextId = 1;
  let edited = false;
  const pending = new Map<number, (response: CoreResponse) => void>();
  worker.addEventListener("message", (event) => {
    const response = (event as MessageEvent<CoreResponse>).data;
    pending.get(response.id)?.(response);
    pending.delete(response.id);
  });
  const ask = (cmd: string, args: string) =>
    new Promise<CoreResponse>((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      worker.postMessage({ id, cmd, args } satisfies CoreRequest);
    });
  const invoke = async (cmd: string, args: string) => {
    const { result = "null", error, wiki } = await ask(cmd, args);
    if (!edited && wiki && isEdit(cmd, args)) {
      edited = true;
      // Without this, a browser short of space may delete the wiki.
      void navigator.storage?.persist?.();
    }
    if (wiki === "saved") hideNotSaved();
    if (wiki === "not-opened") showNotOpened(savedFiles);
    if (wiki === "not-saved") {
      showNotSaved(
        error ?? "",
        async () => (await ask(EXPORT_FILES, "{}")).result,
        () => invoke(SAVE_AGAIN, "{}"),
      );
    } else if (error !== undefined) throw new Error(error);
    return result;
  };
  return { invoke };
};
