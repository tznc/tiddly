// The web app shell as the Docusaurus site loads it (web/plugins/app-shell.ts).
// main.tsx is the desktop entry; this one leaves mounting to the site. The
// site links App.css itself, built by `npm run build:app-css`.
import App from "../App";
import { followThemePreference } from "../wiki/theme-mode";
import { supabase } from "../sync/auth";
import { openInThisTab } from "./one-tab";
import { openedWiki, resolveWiki, wikiParam } from "./open-wiki";
import { StartGate } from "./StartProblem";
import { installTauriShim } from "./tauri-shim";
import { connectWorkerCore } from "./worker-core";

// App commands go to the wasm core in a worker (core-worker.ts), which also
// keeps the wiki in IndexedDB.
// The bundler only builds a worker written inline as below; the site's base
// (e.g. /app/) and the wiki to open go to the worker as its name.
installTauriShim(window as unknown as Record<string, unknown>, async () => {
  openedWiki.id = await resolveWiki(wikiParam(window.location.search), supabase);
  let worker: Worker | undefined;
  await openInThisTab(openedWiki.id, () => worker?.terminate());
  worker = new Worker(new URL("./core-worker.ts", import.meta.url), {
    name: JSON.stringify({ base: import.meta.env.BASE_URL, wiki: openedWiki.id }),
  });
  return connectWorkerCore(worker);
});
followThemePreference();

const WebApp = () => (
  <StartGate>
    <App />
  </StartGate>
);

export default WebApp;
