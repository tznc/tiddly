/**
 * Opens the citation settings dialog from the Cmd+K palette ("Citation settings") or from the
 * editor's citation picker (the `tiddly-cite:open-settings` window event).
 * Built to `$:/plugins/tiddly-cite/settings.js` (module-type: startup).
 */
import { createRoot, type Root } from "react-dom/client";

import type { TauriBridge } from "../../bridge";
import { registerPaletteCommands } from "../tiddly-cmdk/commands";
import { OPEN_SETTINGS_EVENT } from "./config";
import {
  type CiteSettingsApi,
  CitationSettingsDialog,
  type SettingsWiki,
} from "./settings";

declare const $tw: {
  wiki: {
    getTiddlerText(title: string, fallback?: string): string | null;
    addTiddler(tiddler: unknown): void;
  };
  Tiddler: new (fields: Record<string, unknown>) => unknown;
};
declare const exports: Record<string, unknown>;

type BridgeHost = { __TW_TAURI_BRIDGE__?: Partial<TauriBridge> };

const bridge = (): Partial<TauriBridge> | undefined => {
  const own = (window as unknown as BridgeHost).__TW_TAURI_BRIDGE__;
  if (own) return own;
  try {
    return (window.parent as unknown as BridgeHost | null)?.__TW_TAURI_BRIDGE__;
  } catch {
    return undefined;
  }
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;

const close = () => {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
};

const open = () => {
  const api = bridge();
  if (root || !api?.cite_sources) return;
  const wiki: SettingsWiki = {
    getText: (title) => $tw.wiki.getTiddlerText(title, "") ?? "",
    setText: (title, text) =>
      $tw.wiki.addTiddler(new $tw.Tiddler({ title, text })),
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(
    <CitationSettingsDialog
      api={api as CiteSettingsApi}
      onOpenChange={(next) => !next && close()}
      open
      wiki={wiki}
    />,
  );
};

exports.name = "tiddly-cite-settings";
exports.platforms = ["browser"];
exports.after = ["startup"];
exports.synchronous = true;

exports.startup = () => {
  registerPaletteCommands($tw as unknown as Record<string, unknown>, [
    // Open after the palette has closed: two modal dialogs at once fight over focus forever.
    {
      id: "tiddly-cite-settings",
      label: "Citation settings",
      run: () => setTimeout(open, 0),
    },
  ]);
  window.addEventListener(OPEN_SETTINGS_EVENT, open);
};
