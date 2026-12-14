import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

import { tauriInvoke } from "./tauri-invoke";

import type {
  ExportSubwikiRequest,
  ExportSubwikiResponse,
  GraphIndexStatus,
  GraphNetworkResponse,
  GraphNodeDetailResponse,
  HistoryVersionSummary,
  ImportTiddlerFilesResult,
  RagIndexStatus,
  RagReindexResponse,
  SemanticSearchResponse,
  SubwikiListResponse,
  SubwikiRecord,
  TwFields,
  TwPutTiddlerResult,
  TwStatus,
  WorkflowRunRecord,
} from "./types";

export type * from "./types";

function tauriWindowLabelForInvoke(): string | undefined {
  try {
    return WebviewWindow.getCurrent().label;
  } catch {
    return undefined;
  }
}

/** Resolves the desktop shell wiki window; NAPI / Vitest fall back to `main`. */
function withWindowLabel(
  args: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...args,
    windowLabel: tauriWindowLabelForInvoke() ?? "main",
  };
}

/** --- Shell state (Rust `AppHost` / `SharedAppState`) ---------------------------- */

export interface WikiSummary {
  id: string;
  displayName: string;
  rootPath: string;
  platform: "desktop" | "mobile";
}

export interface SharedAppState {
  themeEnabled: boolean;
  dataRoot: string;
  platform: "desktop" | "mobile";
  onboarding: boolean;
  currentWiki: WikiSummary | null;
  recentWikis: WikiSummary[];
  mobileWikis: WikiSummary[];
}

export const getSharedAppState = () =>
  tauriInvoke<SharedAppState>("get_shared_app_state", withWindowLabel());

export const openDesktopWiki = (path: string) =>
  tauriInvoke<SharedAppState>("open_desktop_wiki", withWindowLabel({path: path}));

export const openDesktopPath = (path: string) =>
  tauriInvoke<SharedAppState>("open_desktop_path", { path });

export const openRecentWiki = (id: string) =>
  tauriInvoke<SharedAppState>("open_recent_wiki", withWindowLabel({ id }));

export const listMobileWikis = () =>
  tauriInvoke<WikiSummary[]>("list_mobile_wikis");

export const createMobileWiki = (name: string) =>
  tauriInvoke<SharedAppState>("create_mobile_wiki", withWindowLabel({ name }));

export const switchWiki = (id: string) =>
  tauriInvoke<SharedAppState>("switch_wiki", withWindowLabel({ id }));

/** --- TiddlyWiki sync / host bridge IPC -------------------------------- */

export const twGetStatus = () =>
  tauriInvoke<TwStatus>("tw_get_status", withWindowLabel());

export const twGetSkinnyTiddlers = () =>
  tauriInvoke<TwFields[]>("tw_get_skinny_tiddlers", withWindowLabel());

export const twReloadWikiStore = () =>
  tauriInvoke<void>("tw_reload_wiki_store", withWindowLabel());

export const twGetTiddler = (title: string) =>
  tauriInvoke<TwFields>("tw_get_tiddler", withWindowLabel({ title }));

export const twPutTiddler = (title: string, fields: TwFields) =>
  tauriInvoke<TwPutTiddlerResult>(
    "tw_put_tiddler",
    withWindowLabel({ title, fields }),
  );

export const twDeleteTiddler = (title: string) =>
  tauriInvoke<void>("tw_delete_tiddler", withWindowLabel({ title }));

export const twRenameTiddler = (oldTitle: string, newTitle: string) =>
  tauriInvoke<TwPutTiddlerResult>(
    "tw_rename_tiddler",
    withWindowLabel({ oldTitle, newTitle }),
  );

/** Imports dropped `.tid` / `.json` tiddler files (e.g. from a drag-and-drop) into the active wiki. */
export const importTiddlerFiles = (paths: string[]) =>
  tauriInvoke<ImportTiddlerFilesResult>(
    "import_tiddler_files",
    withWindowLabel({ paths }),
  );

export const semanticSearch = (query: string, limit = 25, debug = false) =>
  tauriInvoke<SemanticSearchResponse>(
    "semantic_search",
    withWindowLabel({ query, limit, debug }),
  );

export const ragIndexStatus = () =>
  tauriInvoke<RagIndexStatus>("rag_index_status", withWindowLabel());

export const ragReindex = (full = true) =>
  tauriInvoke<RagReindexResponse>("rag_reindex", withWindowLabel({ full }));

export const graphIndexStatus = () =>
  tauriInvoke<GraphIndexStatus>("graph_index_status", withWindowLabel());

export const graphReindex = () =>
  tauriInvoke<GraphIndexStatus>("graph_reindex", withWindowLabel());

export const graphNetwork = () =>
  tauriInvoke<GraphNetworkResponse>("graph_network", withWindowLabel());

export const graphNodeDetail = (title: string) =>
  tauriInvoke<GraphNodeDetailResponse>("graph_node_detail", withWindowLabel({ title }));

/** --- Version history (SQLite tiddler snapshots) ----------------------- */

export const historyListVersions = (title: string) =>
  tauriInvoke<HistoryVersionSummary[]>("history_list_versions", withWindowLabel({ title }));

export const historyGetVersion = (title: string, versionId: number) =>
  tauriInvoke<TwFields>("history_get_version", withWindowLabel({ title, versionId }));

export const historyRestoreVersion = (title: string, versionId: number) =>
  tauriInvoke<TwPutTiddlerResult>(
    "history_restore_version",
    withWindowLabel({ title, versionId }),
  );

/** --- Workflow engine (run history is Rust/SQLite-owned; definitions are ordinary tiddlers) --- */

export const workflowRunNow = (title: string) =>
  tauriInvoke<WorkflowRunRecord>("workflow_run_now", withWindowLabel({ title }));

export const workflowHistory = (title?: string, limit = 50) =>
  tauriInvoke<WorkflowRunRecord[]>(
    "workflow_history",
    withWindowLabel({ title: title ?? null, limit }),
  );

export const subwikiList = () =>
  tauriInvoke<SubwikiListResponse>("subwiki_list", withWindowLabel());

export const subwikiAdd = (name: string, path: string) =>
  tauriInvoke<SubwikiRecord>("subwiki_add", withWindowLabel({ name, path }));

export const subwikiRename = (id: string, name: string) =>
  tauriInvoke<SubwikiRecord>("subwiki_rename", withWindowLabel({ id, name }));

export const subwikiConfigure = (id: string, name: string, path: string) =>
  tauriInvoke<SubwikiRecord>("subwiki_configure", withWindowLabel({ id, name, path }));

export const subwikiSwitch = (id?: string | null) =>
  tauriInvoke<void>("subwiki_switch", withWindowLabel({ id: id ?? null }));

export const subwikiDelete = (id: string) =>
  tauriInvoke<void>("subwiki_delete", withWindowLabel({ id }));

export const subwikiMoveTiddler = (
  fromId: string | null | undefined,
  toId: string | null | undefined,
  title: string,
  newTitle?: string,
) =>
  tauriInvoke<void>(
    "subwiki_move_tiddler",
    withWindowLabel({
      fromId: fromId ?? null,
      toId: toId ?? null,
      title,
      newTitle: newTitle ?? null,
    }),
  );

export const subwikiExport = (request?: ExportSubwikiRequest) =>
  tauriInvoke<ExportSubwikiResponse>(
    "subwiki_export",
    withWindowLabel({
      subwikiIds: request?.subwikiIds ?? [],
      mode: request?.mode ?? "singleHtml",
      theme: request?.theme ?? "tiddly-theme",
    }),
  );

export const pickFolder = () => tauriInvoke<string | null>("pick_folder");

export const openDirectory = (path: string) =>
  tauriInvoke<void>("open_directory", { path });

/** --- Calendar (tiddly-calendar) --------------------------------------- */

/** Native multi-file picker filtered to `.ics`. Empty array if cancelled. */
export const pickIcsFiles = () => tauriInvoke<string[]>("pick_ics_files");

/** Opens an `https://` URL in the system browser (e.g. Google Calendar "quick add"). */
export const calendarOpenUrl = (url: string) =>
  tauriInvoke<void>("calendar_open_url", { url });

/** Writes a single-event `.ics` to a temp file and opens it with the OS default handler. */
export const calendarExportIcsFile = (fileName: string, contents: string) =>
  tauriInvoke<string>("calendar_export_ics_file", { fileName, contents });

/** --- Embedded AI agent terminals (portable-pty backed) ------------------------- */

export type AgentProvider = "cursor" | "claude" | "codex";

export interface TerminalSessionInfo {
  sessionId: string;
  provider: AgentProvider;
  cwd: string;
}

export const terminalSpawn = (
  provider: AgentProvider,
  cwd: string,
  cols: number,
  rows: number,
) =>
  tauriInvoke<TerminalSessionInfo>("terminal_spawn", {
    provider,
    cwd,
    cols,
    rows,
  });

export const terminalWrite = (sessionId: string, data: string) =>
  tauriInvoke<void>("terminal_write", { sessionId, data });

export const terminalResize = (sessionId: string, cols: number, rows: number) =>
  tauriInvoke<void>("terminal_resize", { sessionId, cols, rows });

export const terminalKill = (sessionId: string) =>
  tauriInvoke<void>("terminal_kill", { sessionId });

export const terminalList = () =>
  tauriInvoke<TerminalSessionInfo[]>("terminal_list");

/** --- Headless AI runs via the user's coding-agent CLI login (see src-tauri/src/ai.rs) --- */

export type AiProvider = "claude" | "codex";

export interface AiRunRequest {
  provider: AiProvider;
  cwd: string;
  prompt: string;
  resumeSessionId?: string;
  model?: string;
  systemPrompt?: string;
}

export type AiEvent =
  | { kind: "started"; providerSessionId: string; model: string | null }
  | { kind: "textDelta"; text: string }
  | { kind: "toolUse"; id: string; name: string; input: unknown }
  | { kind: "toolResult"; toolUseId: string; isError: boolean }
  | { kind: "done"; result: string; isError: boolean; providerSessionId: string | null; costUsd: number | null };

export interface AiProviderStatus {
  available: boolean;
  version: string | null;
  error: string | null;
}

export const aiRun = (request: AiRunRequest) => tauriInvoke<{ runId: string }>("ai_run", { request });

export const aiCancel = (runId: string) => tauriInvoke<void>("ai_cancel", { runId });

export const aiProviderStatus = (provider: AiProvider) =>
  tauriInvoke<AiProviderStatus>("ai_provider_status", { provider });
