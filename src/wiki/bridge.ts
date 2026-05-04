import { isTauriRuntime, tauriInvoke } from "../tauri-invoke";

export interface TwStatus {
  username: string;
  anonymous: boolean;
  /** From Rust `read_only` (camelCase in JSON). */
  readOnly: boolean;
  space: {
    recipe: string;
  };
  wikiRootPath?: string | null;
}

export type TwFields = Record<string, string>;

export interface TwPutTiddlerResult {
  bag: string;
  revision: string;
  /** Absolute path to the written `.tid` file. */
  savedPath: string;
}

export interface TauriBridge {
  tw_get_status: () => Promise<TwStatus>;
  tw_get_skinny_tiddlers: () => Promise<TwFields[]>;
  /** Rescan the wiki `tiddlers/` folder so sync sees external file changes. */
  tw_reload_wiki_store: () => Promise<void>;
  tw_get_tiddler: (title: string) => Promise<TwFields>;
  tw_put_tiddler: (title: string, fields: TwFields) => Promise<TwPutTiddlerResult>;
  tw_delete_tiddler: (title: string) => Promise<void>;
}

export const bridge: TauriBridge = {
  tw_get_status: async () => {
    console.info("[tiddly] tw_get_status →");
    try {
      const result = await tauriInvoke<TwStatus>("tw_get_status");
      console.info("[tiddly] tw_get_status ok", { username: result.username, wikiRootPath: result.wikiRootPath });
      return result;
    } catch (error) {
      console.error("[tiddly] tw_get_status err", error);
      throw error;
    }
  },
  tw_get_skinny_tiddlers: async () => {
    console.info("[tiddly] tw_get_skinny_tiddlers →");
    try {
      const result = await tauriInvoke<TwFields[]>("tw_get_skinny_tiddlers");
      console.info("[tiddly] tw_get_skinny_tiddlers ok", { count: result.length });
      return result;
    } catch (error) {
      console.error("[tiddly] tw_get_skinny_tiddlers err", error);
      throw error;
    }
  },
  tw_reload_wiki_store: () => tauriInvoke<void>("tw_reload_wiki_store"),
  tw_get_tiddler: async (title) => {
    console.info("[tiddly] tw_get_tiddler →", title);
    try {
      const result = await tauriInvoke<TwFields>("tw_get_tiddler", { title });
      console.info("[tiddly] tw_get_tiddler ok", title);
      return result;
    } catch (error) {
      console.error("[tiddly] tw_get_tiddler err", title, error);
      throw error;
    }
  },
  tw_put_tiddler: async (title, fields) => {
    console.info("[tiddly] tw_put_tiddler →", title);
    try {
      const result = await tauriInvoke<TwPutTiddlerResult>("tw_put_tiddler", { title, fields });
      console.info("[tiddly] tw_put_tiddler ok", { title, savedPath: result.savedPath, revision: result.revision });
      return result;
    } catch (error) {
      console.error("[tiddly] tw_put_tiddler err", { title, error });
      throw error;
    }
  },
  tw_delete_tiddler: async (title) => {
    console.info("[tiddly] tw_delete_tiddler →", title);
    try {
      await tauriInvoke<void>("tw_delete_tiddler", { title });
      console.info("[tiddly] tw_delete_tiddler ok", title);
    } catch (error) {
      console.error("[tiddly] tw_delete_tiddler err", title, error);
      throw error;
    }
  },
};

declare global {
  interface Window {
    __TW_TAURI_BRIDGE__?: TauriBridge;
  }
}

export function installTauriBridge() {
  const hasTauri = isTauriRuntime();
  console.info("[tiddly] installTauriBridge", { hasTauri });
  window.__TW_TAURI_BRIDGE__ = bridge;
}

export function removeTauriBridge() {
  console.info("[tiddly] removeTauriBridge");
  delete window.__TW_TAURI_BRIDGE__;
}
