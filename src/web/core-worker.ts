// Web Worker entry: hosts the wasm core (core-host.ts). Started by entry.tsx.
import { RELOAD_KEYS, serveCore } from "./core-host";
import { loadWebCore } from "./load-core";
import { moveUnsavedWiki } from "./open-wiki";
import { idbStorage, loadSaved, saveWiki } from "./wiki-storage";

// The app's tsconfig has no webworker lib; type the worker scope by hand.
const scope = self as unknown as Pick<Worker, "postMessage" | "addEventListener"> & {
  name: string;
};

// entry.tsx names the worker with the site's base (e.g. /app/) and the wiki to open.
const opened = JSON.parse(scope.name) as { base: string; wiki: string };
let wiki = opened.wiki;
// Tabs share the device keys: the tab that changes them tells the others.
const keysChanged = new BroadcastChannel("tiddly-device-keys");
const handle = serveCore(
  () => loadWebCore(opened.base, loadSaved(wiki)),
  async (saved) => {
    await saveWiki(wiki)(saved);
    if (saved.secrets) keysChanged.postMessage("changed");
  },
  async (wikiId) => {
    await moveUnsavedWiki(idbStorage, wikiId);
    wiki = wikiId;
  },
  () => loadSaved(wiki)("secrets"),
);

keysChanged.addEventListener("message", async () => {
  const { error } = await handle({ id: 0, cmd: RELOAD_KEYS, args: "{}" });
  if (error) console.error("[tiddly] could not take the device keys from another tab", error);
});

scope.addEventListener("message", async (event: MessageEvent) => {
  scope.postMessage(await handle(event.data));
});
