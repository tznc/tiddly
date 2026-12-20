// Loads the Rust core compiled to wasm (scripts/release/build-web-core.sh),
// which the site serves at <base>core/. The bundler must not touch the URL.
import type { WebCore } from "./tauri-shim";

type CoreModule = {
  default: () => Promise<unknown>;
  WebCore: { new (): WebCore; fromFiles?: (files: string) => WebCore };
};

const importAtRuntime = (url: string): Promise<CoreModule> =>
  import(/* webpackIgnore: true */ /* @vite-ignore */ url);

/** Reopens the wiki folder `loadSaved` returns, or starts a fresh wiki. */
export const loadWebCore = async (
  base: string,
  loadSaved: () => Promise<string | undefined>,
  importModule: (url: string) => Promise<CoreModule> = importAtRuntime,
): Promise<WebCore> => {
  const core = await importModule(`${base}core/tiddly_web_core.js`);
  await core.default();
  const saved = await loadSaved().catch(() => undefined);
  if (saved !== undefined && core.WebCore.fromFiles) {
    try {
      return core.WebCore.fromFiles(saved);
    } catch (error) {
      console.error(
        "[tiddly] could not reopen the saved wiki; starting a new one",
        error,
      );
    }
  }
  return new core.WebCore();
};
