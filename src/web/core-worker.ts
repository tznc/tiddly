// Web Worker entry: hosts the wasm core (core-host.ts). Started by entry.tsx.
import { serveCore } from "./core-host";
import { loadWebCore } from "./load-core";
import { titleNewWiki } from "./browser-wikis";
import { deleteWiki, moveBrowserWiki } from "./open-wiki";
import { idbStorage, loadSaved, saveWiki } from "./wiki-storage";

// The app's tsconfig has no webworker lib; type the worker scope by hand.
const scope = self as unknown as Pick<Worker, "postMessage" | "addEventListener"> & {
  name: string;
};

// entry.tsx names the worker with the site's base (e.g. /app/), the wiki to
// open and, for a wiki made with New wiki…, its name.
const opened = JSON.parse(scope.name) as { base: string; wiki: string; name?: string };
let wiki = opened.wiki;
const load = async () => {
  const fresh = (await loadSaved(wiki)("files").catch(() => undefined)) === undefined;
  const core = await loadWebCore(opened.base, loadSaved(wiki));
  if (fresh && opened.name) titleNewWiki(core, opened.name);
  return core;
};
const handle = serveCore(
  load,
  (saved) => saveWiki(wiki)(saved),
  async (wikiId) => {
    await moveBrowserWiki(idbStorage, wiki, wikiId);
    wiki = wikiId;
  },
  () => deleteWiki(idbStorage, wiki),
);

scope.addEventListener("message", async (event: MessageEvent) => {
  scope.postMessage(await handle(event.data));
});
