// The web app shell as the Docusaurus site loads it (web/plugins/app-shell.ts).
// main.tsx is the desktop entry; this one leaves mounting to the site. The
// site links App.css itself, built by `npm run build:app-css`.
import App from "../App";
import { followThemePreference } from "../wiki/theme-mode";
import { supabase } from "../sync/auth";
import { browserWikiName, hasBrowserWiki } from "./browser-wikis";
import { openedWiki, resolveWiki, wikiParam } from "./open-wiki";
import { installTauriShim } from "./tauri-shim";
import { WikiGate } from "./WikiGate";
import { idbStorage } from "./wiki-storage";
import { connectWorkerCore } from "./worker-core";

// App commands go to the wasm core in a worker (core-worker.ts), which also
// keeps the wiki in IndexedDB.
// The bundler only builds a worker written inline as below; the site's base
// (e.g. /app/) and the wiki to open go to the worker as its name.
const wiki = wikiParam(window.location.search);
installTauriShim(window as unknown as Record<string, unknown>, async () => {
  openedWiki.id = await resolveWiki(wiki, supabase);
  return connectWorkerCore(
    new Worker(new URL("./core-worker.ts", import.meta.url), {
      name: JSON.stringify({
        base: import.meta.env.BASE_URL,
        wiki: openedWiki.id,
        name: browserWikiName(localStorage, openedWiki.id),
      }),
    }),
  );
});
followThemePreference();

const found = hasBrowserWiki(wiki, localStorage, idbStorage);
const WebApp = () => (
  <WikiGate found={found}>
    <App />
  </WikiGate>
);

export default WebApp;
