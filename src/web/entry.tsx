// The web app shell as the Docusaurus site loads it (web/plugins/app-shell.ts).
// main.tsx is the desktop entry; this one leaves mounting to the site. The
// site links App.css itself, built by `npm run build:app-css`.
import App from "../App";
import { followThemePreference } from "../wiki/theme-mode";
import { loadWebCore } from "./load-core";
import { installTauriShim } from "./tauri-shim";

// App commands go to the wasm core instead of a Tauri backend.
installTauriShim(window as unknown as Record<string, unknown>, () =>
  loadWebCore(import.meta.env.BASE_URL),
);
followThemePreference();

export default App;
