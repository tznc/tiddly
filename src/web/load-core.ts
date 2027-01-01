// Loads the Rust core compiled to wasm (scripts/release/build-web-core.sh),
// which the site serves at <base>core/. The bundler must not touch the URL.
import type { SavedWiki } from "./wiki-storage";

/** The wasm-bindgen `WebCore` (src-tauri/src/web.rs). */
export type WasmCore = {
  invoke: (cmd: string, args: string) => string;
  exportFiles?: () => string;
  /** The files changed since the last call, as `exportFiles` gives them; null for a removed one. */
  takeChanges?: () => string;
  exportSecrets?: () => string;
  importSecrets?: (secrets: string) => void;
  exportApprovalKey?: () => string;
  importApprovalKey?: (key: string) => void;
  exportDb?: () => Uint8Array;
  importDb?: (db: Uint8Array) => void;
  renameFormerTitles?: () => void;
};

type CoreModule = {
  default: () => Promise<unknown>;
  WebCore: { new (): WasmCore; fromFiles?: (files: string) => WasmCore; prototype?: Partial<WasmCore> };
};

const importAtRuntime = (url: string): Promise<CoreModule> => import(/* webpackIgnore: true */ /* @vite-ignore */ url);

/** Reopens the wiki `loadSaved` returns (folder, saved keys, sync
 * database), or starts a fresh wiki when nothing is saved. Fails when a saved
 * record cannot be read: a fresh wiki would then be saved over it. */
export const loadWebCore = async (
  base: string,
  loadSaved: (key: keyof SavedWiki, spliced?: boolean) => Promise<SavedWiki[keyof SavedWiki] | undefined>,
  importModule: (url: string) => Promise<CoreModule> = importAtRuntime,
): Promise<WasmCore> => {
  const core = await importModule(`${base}core/tiddly_web_core.js`);
  await core.default();
  const { fromFiles, prototype } = core.WebCore;
  // A core with takeChanges reads the changes appended to the base (wiki-storage.ts).
  const files = await loadSaved("files", !!prototype?.takeChanges);
  const wiki = files !== undefined && fromFiles ? fromFiles(files as string) : new core.WebCore();
  const secrets = await loadSaved("secrets");
  try {
    if (secrets !== undefined) wiki.importSecrets?.(secrets as string);
  } catch (error) {
    // The recovery key brings the device keys back; the notes do not need them.
    console.error("[tiddly] could not restore the saved device keys", error);
  }
  const approval = await loadSaved("approval");
  try {
    if (approval !== undefined) wiki.importApprovalKey?.(approval as string);
  } catch (error) {
    // Without this key the user reviews the plugins again.
    console.error("[tiddly] could not restore the saved plugin approval key", error);
  }
  const db = await loadSaved("db");
  if (db !== undefined) wiki.importDb?.(db as Uint8Array);
  wiki.renameFormerTitles?.();
  return wiki;
};
