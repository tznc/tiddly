// Web Worker entry: hosts the wasm core (core-host.ts). Started by entry.tsx.
import { serveCore } from "./core-host";
import { loadWebCore } from "./load-core";
import { moveUnsavedWiki } from "./open-wiki";
import { idbStorage, loadSaved, saveWiki } from "./wiki-storage";

// The app's tsconfig has no webworker lib; type the worker scope by hand.
const scope = self as unknown as Pick<
  Worker,
  "postMessage" | "addEventListener"
> & {
  name: string;
};

// entry.tsx names the worker with the site's base (e.g. /app/) and the wiki to open.
const opened = JSON.parse(scope.name) as { base: string; wiki: string };
let wiki = opened.wiki;
const handle = serveCore(
  () => loadWebCore(opened.base, loadSaved(wiki)),
  (saved) => saveWiki(wiki)(saved),
  async (wikiId) => {
    await moveUnsavedWiki(idbStorage, wikiId);
    wiki = wikiId;
  },
);

scope.addEventListener("message", async (event: MessageEvent) => {
  scope.postMessage(await handle(event.data));
});
