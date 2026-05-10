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

export interface SemanticSearchResult {
  title: string;
  score: number;
  snippet: string;
  matchKinds: string[];
}

export interface SemanticSearchResponse {
  results: SemanticSearchResult[];
  debug?: {
    query: string;
    queryTokenCount: number;
    docsConsidered: number;
    sparseCandidates: number;
    denseCandidates: number;
    fusedCandidates: number;
    graphNodes: number;
  } | null;
}

export interface RagIndexStatus {
  ready: boolean;
  docsIndexed: number;
  chunksIndexed: number;
  lastIndexedAt: string;
  mode: string;
}

export interface RagReindexResponse {
  status: "started" | "completed";
}

export interface SubwikiRecord {
  id: string;
  name: string;
  path: string;
  createdAt: string;
  lastOpenedAt: string;
}

export interface SubwikiListResponse {
  mainRootPath: string;
  activeSubwikiId?: string | null;
  subwikis: SubwikiRecord[];
}

export interface ExportSubwikiResponse {
  outputDir: string;
  exported: { id: string; name: string; path: string }[];
}

export type ExportMode = "static" | "singleHtml";
export type ExportTheme = "tiddly-theme" | "vanilla";

export interface ExportSubwikiRequest {
  subwikiIds?: string[];
  mode?: ExportMode;
  theme?: ExportTheme;
}

export interface TauriBridge {
  tw_get_status: () => Promise<TwStatus>;
  tw_get_skinny_tiddlers: () => Promise<TwFields[]>;
  /** Rescan the wiki `tiddlers/` folder so sync sees external file changes. */
  tw_reload_wiki_store: () => Promise<void>;
  tw_get_tiddler: (title: string) => Promise<TwFields>;
  tw_put_tiddler: (title: string, fields: TwFields) => Promise<TwPutTiddlerResult>;
  tw_delete_tiddler: (title: string) => Promise<void>;
  tw_rename_tiddler: (oldTitle: string, newTitle: string) => Promise<TwPutTiddlerResult>;
  semantic_search: (query: string, limit?: number, debug?: boolean) => Promise<SemanticSearchResponse>;
  rag_index_status: () => Promise<RagIndexStatus>;
  rag_reindex: (full?: boolean) => Promise<RagReindexResponse>;
  subwiki_list: () => Promise<SubwikiListResponse>;
  subwiki_add: (name: string, path: string) => Promise<SubwikiRecord>;
  subwiki_rename: (id: string, name: string) => Promise<SubwikiRecord>;
  subwiki_switch: (id?: string | null) => Promise<void>;
  subwiki_move_tiddler: (
    fromId: string | null | undefined,
    toId: string | null | undefined,
    title: string,
    newTitle?: string,
  ) => Promise<void>;
  subwiki_export: (request?: ExportSubwikiRequest) => Promise<ExportSubwikiResponse>;
  pick_folder: () => Promise<string | null>;
  open_directory: (path: string) => Promise<void>;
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
  tw_rename_tiddler: async (oldTitle, newTitle) => {
    console.info("[tiddly] tw_rename_tiddler →", oldTitle, "→", newTitle);
    try {
      const result = await tauriInvoke<TwPutTiddlerResult>("tw_rename_tiddler", { oldTitle, newTitle });
      console.info("[tiddly] tw_rename_tiddler ok", { newTitle, savedPath: result.savedPath });
      return result;
    } catch (error) {
      console.error("[tiddly] tw_rename_tiddler err", { oldTitle, newTitle, error });
      throw error;
    }
  },
  semantic_search: async (query, limit = 25, debug = false) => {
    return tauriInvoke<SemanticSearchResponse>("semantic_search", { query, limit, debug });
  },
  rag_index_status: () => tauriInvoke<RagIndexStatus>("rag_index_status"),
  rag_reindex: (full = true) => tauriInvoke<RagReindexResponse>("rag_reindex", { full }),
  subwiki_list: () => tauriInvoke<SubwikiListResponse>("subwiki_list"),
  subwiki_add: (name, path) => tauriInvoke<SubwikiRecord>("subwiki_add", { name, path }),
  subwiki_rename: (id, name) => tauriInvoke<SubwikiRecord>("subwiki_rename", { id, name }),
  subwiki_switch: (id) => tauriInvoke<void>("subwiki_switch", { id: id ?? null }),
  subwiki_move_tiddler: (fromId, toId, title, newTitle) =>
    tauriInvoke<void>("subwiki_move_tiddler", {
      fromId: fromId ?? null,
      toId: toId ?? null,
      title,
      newTitle: newTitle ?? null,
    }),
  subwiki_export: (request) =>
    tauriInvoke<ExportSubwikiResponse>("subwiki_export", {
      subwikiIds: request?.subwikiIds ?? [],
      mode: request?.mode ?? "singleHtml",
      theme: request?.theme ?? "tiddly-theme",
    }),
  pick_folder: () => tauriInvoke<string | null>("pick_folder"),
  open_directory: (path) => tauriInvoke<void>("open_directory", { path }),
};

declare global {
  interface Window {
    __TW_TAURI_BRIDGE__?: TauriBridge;
  }
}

export function installTauriBridge() {
  const hasTauri = isTauriRuntime();
  console.info("[tiddly] installTauriBridge", { hasTauri });
  (window as Window & { __TW_TAURI_BRIDGE__?: unknown }).__TW_TAURI_BRIDGE__ = bridge;
}

export function removeTauriBridge() {
  console.info("[tiddly] removeTauriBridge");
  delete window.__TW_TAURI_BRIDGE__;
}
