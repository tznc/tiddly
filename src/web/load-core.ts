// Loads the Rust core compiled to wasm (scripts/release/build-web-core.sh),
// which the site serves at <base>core/. The bundler must not touch the URL.
import type { WebCore } from "./tauri-shim";

type CoreModule = { default: () => Promise<unknown>; WebCore: new () => WebCore };

const importAtRuntime = (url: string): Promise<CoreModule> =>
  import(/* webpackIgnore: true */ /* @vite-ignore */ url);

export const loadWebCore = async (
  base: string,
  importModule: (url: string) => Promise<CoreModule> = importAtRuntime,
): Promise<WebCore> => {
  const core = await importModule(`${base}core/tiddly_web_core.js`);
  await core.default();
  return new core.WebCore();
};
