// The web app shell as the Docusaurus site loads it (web/plugins/app-shell.ts).
// main.tsx is the desktop entry; this one leaves mounting to the site. The
// site links App.css itself, built by `npm run build:app-css`.
import App from "../App";
import { followThemePreference } from "../wiki/theme-mode";
import { installTauriShim } from "./tauri-shim";
import { connectWorkerCore } from "./worker-core";

// App commands go to the wasm core in a worker (core-worker.ts), which also
// keeps the wiki in IndexedDB.
// The bundler only builds a worker written inline as below; the site's base
// (e.g. /app/) goes to the worker as its name.
installTauriShim(window as unknown as Record<string, unknown>, async () =>
  connectWorkerCore(
    new Worker(new URL("./core-worker.ts", import.meta.url), {
      name: import.meta.env.BASE_URL,
    }),
  ),
);
followThemePreference();

export default App;
