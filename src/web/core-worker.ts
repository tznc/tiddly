// Web Worker entry: hosts the wasm core (core-host.ts). Started by entry.tsx.
import { serveCore } from "./core-host";
import { loadWebCore } from "./load-core";
import { loadSavedWiki, saveWiki } from "./wiki-storage";

// The app's tsconfig has no webworker lib; type the worker scope by hand.
const scope = self as unknown as Pick<
  Worker,
  "postMessage" | "addEventListener"
> & {
  name: string;
};

const handle = serveCore(
  // entry.tsx names the worker after the site's base (e.g. /app/).
  () => loadWebCore(scope.name || "/", loadSavedWiki),
  async (files) => {
    await saveWiki(files);
  },
);

scope.addEventListener("message", async (event: MessageEvent) => {
  scope.postMessage(await handle(event.data));
});
