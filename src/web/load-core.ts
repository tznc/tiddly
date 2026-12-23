// Loads the Rust core compiled to wasm (scripts/release/build-web-core.sh),
// which the site serves at <base>core/. The bundler must not touch the URL.
import type { SavedWiki } from "./wiki-storage";

/** The wasm-bindgen `WebCore` (src-tauri/src/web.rs). */
export type WasmCore = {
  invoke: (cmd: string, args: string) => string;
  exportFiles?: () => string;
  exportSecrets?: () => string;
  importSecrets?: (secrets: string) => void;
  exportApprovalKey?: () => string;
  importApprovalKey?: (key: string) => void;
  exportDb?: () => Uint8Array;
  importDb?: (db: Uint8Array) => void;
};

type CoreModule = {
  default: () => Promise<unknown>;
  WebCore: { new (): WasmCore; fromFiles?: (files: string) => WasmCore };
};

const importAtRuntime = (url: string): Promise<CoreModule> => import(/* webpackIgnore: true */ /* @vite-ignore */ url);

/** Reopens the wiki `loadSaved` returns (folder, device keys,
 * plugin approval key, sync database), or starts a fresh wiki. */
export const loadWebCore = async (
  base: string,
  loadSaved: (key: keyof SavedWiki) => Promise<SavedWiki[keyof SavedWiki] | undefined>,
  importModule: (url: string) => Promise<CoreModule> = importAtRuntime,
): Promise<WasmCore> => {
  const core = await importModule(`${base}core/tiddly_web_core.js`);
  await core.default();
  const load = (key: keyof SavedWiki) => loadSaved(key).catch(() => undefined);
  const restore = (what: string, step: () => void) => {
    try {
      step();
      return true;
    } catch (error) {
      console.error(`[tiddly] could not restore the saved ${what}`, error);
      return false;
    }
  };
  const files = await load("files");
  let wiki: WasmCore | undefined;
  const { fromFiles } = core.WebCore;
  if (typeof files === "string" && fromFiles) {
    restore("wiki; starting a new one", () => {
      wiki = fromFiles(files);
    });
  }
  wiki ??= new core.WebCore();
  const secrets = await load("secrets");
  if (typeof secrets === "string") restore("device keys", () => wiki?.importSecrets?.(secrets));
  const approval = await load("approval");
  if (typeof approval === "string") restore("plugin approval key", () => wiki?.importApprovalKey?.(approval));
  const db = await load("db");
  if (db instanceof Uint8Array) restore("sync database", () => wiki?.importDb?.(db));
  return wiki;
};
