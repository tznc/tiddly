// The web app shell as the Docusaurus site loads it (web/plugins/app-shell.ts).
// main.tsx is the desktop entry; this one leaves mounting to the site. The
// site links App.css itself, built by `npm run build:app-css`.
import App from "../App";
import { followThemePreference } from "../wiki/theme-mode";
import { loadWebCore } from "./load-core";
import { installTauriShim } from "./tauri-shim";
import { loadSavedWiki, saveWiki } from "./wiki-storage";

// App commands go to the wasm core instead of a Tauri backend; each save is
// kept in IndexedDB.
installTauriShim(
  window as unknown as Record<string, unknown>,
  () => loadWebCore(import.meta.env.BASE_URL, loadSavedWiki),
  (core) => {
    const files = core.exportFiles?.();
    if (files)
      saveWiki(files).catch((error) =>
        console.error("[tiddly] could not save the wiki", error),
      );
  },
);
followThemePreference();

export default App;
