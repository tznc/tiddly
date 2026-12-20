// Stands in for Tauri's IPC on the web. `@tauri-apps/api` calls
// `window.__TAURI_INTERNALS__`; this routes app commands to the Rust core
// compiled to wasm (`WebCore` in src-tauri/src/web.rs) instead of a native
// backend. Events never fire on the web, so listen/unlisten are no-ops.

/** The wasm `WebCore`: takes and returns JSON, throws on refusal. */
export type WebCore = {
  invoke: (cmd: string, args: string) => string;
  exportFiles?: () => string;
};

/** Commands that change the wiki folder. */
const WRITES = new Set(["tw_put_tiddler", "tw_delete_tiddler"]);

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const installTauriShim = (
  target: Record<string, unknown>,
  loadCore: () => Promise<WebCore>,
  onChange: (core: WebCore) => void = () => {},
) => {
  let core: Promise<WebCore> | undefined;
  let nextId = 1;

  const invoke = async (cmd: string, args: Record<string, unknown> = {}) => {
    if (cmd === "plugin:event|listen") return nextId++;
    if (cmd.startsWith("plugin:event|")) return null;
    if (cmd.startsWith("plugin:")) throw `${cmd} is not available on the web`;
    core ??= loadCore();
    const loaded = await core;
    let result: unknown;
    try {
      result = JSON.parse(loaded.invoke(cmd, JSON.stringify(args)));
    } catch (error) {
      throw message(error);
    }
    if (WRITES.has(cmd)) onChange(loaded);
    return result;
  };

  const transformCallback = (
    callback?: (response: unknown) => void,
    once = false,
  ) => {
    const id = nextId++;
    target[`_${id}`] = (response: unknown) => {
      if (once) delete target[`_${id}`];
      callback?.(response);
    };
    return id;
  };

  target.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback,
    unregisterCallback: (id: number) => delete target[`_${id}`],
    convertFileSrc: (path: string) => path,
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main", windowLabel: "main" },
    },
  };
  target.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
};
