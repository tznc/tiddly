import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import type { AiEventPayload, AiExitPayload } from "./plugins/tiddly-ai/client";
import {
  browserClose,
  type BrowserEvent,
  browserGo,
  browserOpen,
  browserPlace,
  browserSend,
  browserSnapshot,
  collabAddAccepted as ipcCollabAddAccepted,
  collabCancelInvite as ipcCollabCancelInvite,
  collabInvite as ipcCollabInvite,
  collabMembers as ipcCollabMembers,
  collabRemoveMember as ipcCollabRemoveMember,
  collabWikiInvites as ipcCollabWikiInvites,
  syncConfirmIdentity as ipcSyncConfirmIdentity,
  syncSafetyNumber as ipcSyncSafetyNumber,
  type CollabMember,
  type CollabSharedKey,
  type CollabWikiInvite,
  aiCancel as ipcAiCancel,
  aiClearKey as ipcAiClearKey,
  aiKeyStatus as ipcAiKeyStatus,
  aiProviderStatus as ipcAiProviderStatus,
  aiRun as ipcAiRun,
  aiSetKey as ipcAiSetKey,
  aiTestConnection as ipcAiTestConnection,
  aiHostedModels as ipcAiHostedModels,
  aiUsage as ipcAiUsage,
  ankiAnswer as ipcAnkiAnswer,
  babelRun as ipcBabelRun,
  babelStop as ipcBabelStop,
  orgResolveLink as ipcOrgResolveLink,
  babelSettingsGet as ipcBabelSettingsGet,
  babelTrustCheck as ipcBabelTrustCheck,
  babelTrustGrant as ipcBabelTrustGrant,
  ankiCard as ipcAnkiCard,
  ankiDecks as ipcAnkiDecks,
  ankiDueCards as ipcAnkiDueCards,
  ankiMedia as ipcAnkiMedia,
  ankiStatus as ipcAnkiStatus,
  calendarExportIcsFile as ipcCalendarExportIcsFile,
  citeAddSource as ipcCiteAddSource,
  citeLibrary as ipcCiteLibrary,
  citeRemoveSource as ipcCiteRemoveSource,
  citeReferences as ipcCiteReferences,
  citeRender as ipcCiteRender,
  citeStyles as ipcCiteStyles,
  citeSources as ipcCiteSources,
  calendarOpenUrl as ipcCalendarOpenUrl,
  pdfExportAnnotated as ipcPdfExportAnnotated,
  pdfSyncAnnotations as ipcPdfSyncAnnotations,
  docsExport as ipcDocsExport,
  docsSaveData as ipcDocsSaveData,
  docsFormats as ipcDocsFormats,
  docsRender as ipcDocsRender,
  importTiddlerFiles as ipcImportTiddlerFiles,
  openDirectory as ipcOpenDirectory,
  pickFolder as ipcPickFolder,
  pickBibliographyFiles as ipcPickBibliographyFiles,
  pickIcsFiles as ipcPickIcsFiles,
  graphIndexStatus as ipcGraphIndexStatus,
  graphNetwork as ipcGraphNetwork,
  orgItems as ipcOrgItems,
  orgItemUpdate as ipcOrgItemUpdate,
  graphNodeDetail as ipcGraphNodeDetail,
  graphReindex as ipcGraphReindex,
  historyGetVersion as ipcHistoryGetVersion,
  historyListVersions as ipcHistoryListVersions,
  historyRecentActivity as ipcHistoryRecentActivity,
  historyRename as ipcHistoryRename,
  historyRestoreVersion as ipcHistoryRestoreVersion,
  ragIndexStatus as ipcRagIndexStatus,
  ragReindex as ipcRagReindex,
  semanticSearch as ipcSemanticSearch,
  subwikiAdd as ipcSubwikiAdd,
  subwikiExport as ipcSubwikiExport,
  exportDrawingScenes as ipcExportDrawingScenes,
  saveDrawingExport as ipcSaveDrawingExport,
  subwikiList as ipcSubwikiList,
  subwikiDelete as ipcSubwikiDelete,
  subwikiConfigure as ipcSubwikiConfigure,
  subwikiMoveTiddler as ipcSubwikiMoveTiddler,
  subwikiRename as ipcSubwikiRename,
  subwikiSwitch as ipcSubwikiSwitch,
  terminalKill as ipcTerminalKill,
  terminalResize as ipcTerminalResize,
  terminalSpawn as ipcTerminalSpawn,
  terminalWrite as ipcTerminalWrite,
  twDeleteTiddler as ipcTwDeleteTiddler,
  twGetSkinnyTiddlers as ipcTwGetSkinnyTiddlers,
  twGetStatus as ipcTwGetStatus,
  twGetTiddler as ipcTwGetTiddler,
  twPutTiddler as ipcTwPutTiddler,
  twReloadWikiStore as ipcTwReloadWikiStore,
  twRenameTiddler as ipcTwRenameTiddler,
  workflowHistory as ipcWorkflowHistory,
  workflowRunNow as ipcWorkflowRunNow,
  zoteroCayw as ipcZoteroCayw,
  zoteroSearch as ipcZoteroSearch,
  zoteroStatus as ipcZoteroStatus,
  type AgentProvider,
  type AiProvider,
  type AiProviderStatus,
  type AiKeyStatus,
  type AiUsage,
  type HostedModel,
  type ByokProvider,
  type AiRunRequest,
  type AnkiCard,
  type AnkiDeck,
  type AnkiRating,
  type AnkiStatus,
  type BabelBlockRef,
  type BabelRunRequest,
  type BabelRunResponse,
  type BabelSettings,
  type BabelTrust,
  type CiteItem,
  type CiteReferences,
  type CiteRendered,
  type CiteSourceStatus,
  type CiteStyle,
  type CslItem,
  type DocExportResult,
  type DocRequest,
  type DocTarget,
  type ExportSubwikiRequest,
  type ExportSubwikiResponse,
  type GraphIndexStatus,
  type GraphNetworkResponse,
  type GraphNodeDetailResponse,
  type HistoryActivityEntry,
  type HistoryVersionSummary,
  type ImportTiddlerFilesResult,
  type RagIndexStatus,
  type RagReindexResponse,
  type SemanticSearchResponse,
  type SubwikiListResponse,
  type SubwikiRecord,
  type TerminalSessionInfo,
  type TwFields,
  type TwPutTiddlerResult,
  type TwStatus,
  type WorkflowRunRecord,
  type ZoteroStatus,
} from "../lib/api";
import { IMPORT_ANKI_EVENT } from "../wiki-import";
import { isMobileUserAgent } from "./plugins/lib/mobile";
import { listenInWindow } from "../lib/listen-in-window";
import type { OrgItem, OrgItemUpdate } from "../lib/types";
import { supabase } from "../sync/auth";
import type { AnnotSpec } from "./plugins/tiddly-pdf/writeback-core";

export type {
  AgentProvider,
  AnkiCard,
  AnkiDeck,
  AnkiRating,
  AnkiStatus,
  CiteItem,
  CiteReferences,
  CiteRendered,
  CiteSourceStatus,
  CiteStyle,
  CslItem,
  DocExportResult,
  DocRequest,
  DocTarget,
  ExportMode,
  ExportSubwikiRequest,
  ExportSubwikiResponse,
  ExportTheme,
  GraphIndexStatus,
  GraphNetworkResponse,
  GraphNodeDetailResponse,
  HistoryVersionSummary,
  ImportTiddlerFilesResult,
  RagIndexStatus,
  RagReindexResponse,
  SemanticSearchResponse,
  SemanticSearchResult,
  SubwikiListResponse,
  SubwikiRecord,
  TerminalSessionInfo,
  TwFields,
  TwPutTiddlerResult,
  TwStatus,
  WorkflowRunRecord,
  ZoteroStatus,
} from "../lib/api";

export interface TerminalOutputPayload {
  sessionId: string;
  data: string;
}

export interface TerminalExitPayload {
  sessionId: string;
}

export interface WorkflowRunEventPayload {
  wikiId: string;
  workflowTitle: string;
  status: "success" | "error";
}

export interface TauriBridge {
  /** Babel: whether code blocks may run on this device. Read-only here; the switch is in shell Settings. */
  babel_settings_get: () => Promise<BabelSettings>;
  babel_trust_check: (block: BabelBlockRef) => Promise<BabelTrust>;
  babel_trust_grant: (block: BabelBlockRef) => Promise<BabelTrust>;
  /** Runs a code block; only ever called from a user's Run click. */
  babel_run: (request: BabelRunRequest) => Promise<BabelRunResponse>;
  babel_stop: (runId: string) => Promise<void>;
  /** The note an Org `id:` or `denote:` link names, as `Title` or `Title#Heading`. */
  org_resolve_link: (link: string) => Promise<string | null>;
  tw_get_status: () => Promise<TwStatus>;
  tw_get_skinny_tiddlers: () => Promise<TwFields[]>;
  /** Rescan the wiki `tiddlers/` folder so sync sees external file changes. */
  tw_reload_wiki_store: () => Promise<void>;
  tw_get_tiddler: (title: string) => Promise<TwFields>;
  tw_put_tiddler: (title: string, fields: TwFields) => Promise<TwPutTiddlerResult>;
  tw_delete_tiddler: (title: string) => Promise<void>;
  tw_rename_tiddler: (oldTitle: string, newTitle: string) => Promise<TwPutTiddlerResult>;
  /** The syncadaptor's notes that are not on disk, with the reason for each. Empty when all are. */
  report_unsaved: (unsaved: [title: string, reason: string][]) => void;
  semantic_search: (query: string, limit?: number, debug?: boolean) => Promise<SemanticSearchResponse>;
  /** AnkiConnect (shell commands, not syncadaptor ones): review decks kept in Anki. */
  anki_status: () => Promise<AnkiStatus>;
  anki_decks: () => Promise<AnkiDeck[]>;
  anki_due_cards: (deck: string) => Promise<string[]>;
  anki_card: (cardId: string) => Promise<AnkiCard>;
  anki_answer: (cardId: string, rating: AnkiRating, stateToken: string, elapsedMs: number) => Promise<void>;
  /** A collection media file as a `data:` URL. */
  anki_media: (filename: string) => Promise<string>;
  /** tiddly-cite (shell commands, not syncadaptor ones): bibliography sources and CSL formatting. */
  cite_sources: () => Promise<CiteSourceStatus[]>;
  cite_add_source: (path: string) => Promise<CiteSourceStatus[]>;
  cite_remove_source: (path: string) => Promise<CiteSourceStatus[]>;
  cite_library: () => Promise<CslItem[]>;
  cite_render: (groups: CiteItem[][], style?: string, saved?: CslItem[]) => Promise<CiteRendered>;
  cite_references: (keys: string[]) => Promise<CiteReferences>;
  cite_styles: () => Promise<CiteStyle[]>;
  /** Zotero on this computer (shell commands, not syncadaptor ones): status, Better BibTeX search, picker. */
  zotero_status: () => Promise<ZoteroStatus>;
  zotero_search: (query: string) => Promise<{ id: string; [field: string]: unknown }[]>;
  zotero_cayw: () => Promise<string>;
  rag_index_status: () => Promise<RagIndexStatus>;
  rag_reindex: (full?: boolean) => Promise<RagReindexResponse>;
  graph_index_status: () => Promise<GraphIndexStatus>;
  graph_reindex: () => Promise<GraphIndexStatus>;
  graph_network: () => Promise<GraphNetworkResponse>;
  /** Headings of `.org` notes; an update patches the file. */
  org_items: () => Promise<OrgItem[]>;
  org_item_update: (update: OrgItemUpdate) => Promise<OrgItem>;
  graph_node_detail: (title: string) => Promise<GraphNodeDetailResponse>;
  history_list_versions: (title: string) => Promise<HistoryVersionSummary[]>;
  history_recent_activity: (limit: number) => Promise<HistoryActivityEntry[]>;
  /** Members of this wiki and open invites; owner actions for the share dialog. */
  collab_members: () => Promise<CollabMember[]>;
  collab_wiki_invites: () => Promise<CollabWikiInvite[]>;
  collab_invite: (email: string, role: "editor" | "viewer") => Promise<string>;
  collab_cancel_invite: (id: string) => Promise<void>;
  collab_add_accepted: () => Promise<CollabSharedKey>;
  collab_remove_member: (userId: string) => Promise<void>;
  /** The safety number with a member, and trusting their current identity. */
  sync_safety_number: (userId: string) => Promise<string>;
  sync_confirm_identity: (userId: string, number: string) => Promise<string | null>;
  history_get_version: (title: string, versionId: number) => Promise<TwFields>;
  history_restore_version: (title: string, versionId: number) => Promise<TwPutTiddlerResult>;
  history_rename: (from: string, to: string) => Promise<void>;
  /** Runs a workflow tiddler's action list immediately and records the result to history. */
  workflow_run_now: (title: string) => Promise<WorkflowRunRecord>;
  /** Rust/SQLite-owned run history; omit `title` for every workflow's recent runs. */
  workflow_history: (title?: string, limit?: number) => Promise<WorkflowRunRecord[]>;
  /**
   * Subscribes to the background scheduler's `workflow-run-completed` event (fired after
   * every auto-triggered run, on interval/daily/onSave), same pattern as {@link terminal_subscribe}:
   * the iframe has no Tauri IPC of its own, so this proxies the outer shell's own listener.
   * Returns an unsubscribe function.
   */
  workflow_subscribe: (onRunCompleted: (payload: WorkflowRunEventPayload) => void) => () => void;
  subwiki_list: () => Promise<SubwikiListResponse>;
  subwiki_add: (name: string, path: string) => Promise<SubwikiRecord>;
  subwiki_rename: (id: string, name: string) => Promise<SubwikiRecord>;
  subwiki_configure: (id: string, name: string, path: string) => Promise<SubwikiRecord>;
  subwiki_switch: (id?: string | null) => Promise<void>;
  subwiki_delete: (id: string) => Promise<void>;
  subwiki_move_tiddler: (
    fromId: string | null | undefined,
    toId: string | null | undefined,
    title: string,
    newTitle?: string,
  ) => Promise<void>;
  subwiki_export: (request?: ExportSubwikiRequest) => Promise<ExportSubwikiResponse>;
  /** False where the shell has no working Publish dialog: the web app, and builds with no account server. */
  can_publish: () => boolean;
  /** Scene texts of the drawings an export would include, rendered to SVG before `subwiki_export`. */
  export_drawing_scenes: (subwikiIds: string[]) => Promise<string[]>;
  /** Saves a drawing's PNG/SVG export through the native Save dialog; null when cancelled. */
  save_drawing_export: (fileName: string, format: "png" | "svg", dataBase64: string) => Promise<string | null>;
  pick_folder: () => Promise<string | null>;
  open_directory: (path: string) => Promise<void>;
  /** Imports `.tid` / `.json` / `.ics` files (e.g. from the calendar's "Import" button). */
  import_tiddler_files: (paths: string[]) => Promise<ImportTiddlerFilesResult>;
  /** Native multi-file picker filtered to `.ics`. Empty array if cancelled. */
  pick_ics_files: () => Promise<string[]>;
  /** Picks Anki decks and asks to import them. Desktop only: a phone's picker gives no file path. */
  import_anki_deck?: () => void;
  /** tiddly-cite: choose library files (BibTeX, BibLaTeX, RIS, CSL-JSON). */
  pick_bibliography_files: () => Promise<string[]>;
  /** Opens an `https://` URL in the system browser. */
  calendar_open_url: (url: string) => Promise<void>;
  /** False on tiddly.app, where a page cannot show another website. */
  has_browser: boolean;
  /** False on tiddly.app, which has no coding agent and refuses the AI commands. */
  has_ai: boolean;
  /** Opens a web or mail address in the system browser or a new tab. The wiki frame's sandbox cannot. */
  open_url: (url: string) => void;
  browser_open: typeof browserOpen;
  browser_place: typeof browserPlace;
  browser_go: typeof browserGo;
  browser_send: typeof browserSend;
  browser_snapshot: typeof browserSnapshot;
  browser_close: typeof browserClose;
  /** Proxies the shell's `browser-event` listener, like {@link terminal_subscribe}. */
  browser_subscribe: (handler: (event: BrowserEvent) => void) => () => void;
  /** Writes a single-event `.ics` to a temp file and opens it with the OS default handler. */
  calendar_export_ics_file: (fileName: string, contents: string) => Promise<string>;
  /** Saves a copy of a PDF tiddler with its annotations written in; null if the dialog is cancelled. */
  pdf_export_annotated: (title: string, specs: AnnotSpec[]) => Promise<string | null>;
  /** Writes the annotations into the stored PDF tiddler ("keep the PDF in sync" setting). */
  pdf_sync_annotations: (title: string, specs: AnnotSpec[], stamp: string) => Promise<void>;
  /** tiddly-docs (shell commands): export targets, preview rendering and export to a folder. */
  docs_formats: () => Promise<DocTarget[]>;
  docs_render: (request: DocRequest, target: string) => Promise<string>;
  docs_export: (request: DocRequest, targets: string[], folder: string, fileStem: string) => Promise<DocExportResult[]>;
  docs_save_data: (target: string, data: string, folder: string, fileStem: string) => Promise<DocExportResult>;
  terminal_spawn: (provider: AgentProvider, cwd: string, cols: number, rows: number) => Promise<TerminalSessionInfo>;
  terminal_write: (sessionId: string, data: string) => Promise<void>;
  terminal_resize: (sessionId: string, cols: number, rows: number) => Promise<void>;
  terminal_kill: (sessionId: string) => Promise<void>;
  /**
   * Registers output/exit callbacks against the outer shell's own `terminal-output` /
   * `terminal-exit` Tauri event listeners -- the wiki iframe has no Tauri IPC of its
   * own, so it can't call `listen()` directly. The listeners are set up once, lazily,
   * on first subscription. Returns an unsubscribe function.
   */
  terminal_subscribe: (
    onOutput: (payload: TerminalOutputPayload) => void,
    onExit: (payload: TerminalExitPayload) => void,
  ) => () => void;
  /** Headless run of the user's coding-agent CLI (e.g. `claude -p`) in `request.cwd`. */
  ai_run: (request: AiRunRequest) => Promise<{ runId: string }>;
  ai_cancel: (runId: string) => Promise<void>;
  ai_provider_status: (provider: AiProvider) => Promise<AiProviderStatus>;
  /** BYOK keys are written to the OS keychain; status never includes the key. */
  ai_set_key: (provider: ByokProvider, key: string, baseUrl?: string) => Promise<void>;
  ai_clear_key: (provider: ByokProvider) => Promise<void>;
  ai_key_status: () => Promise<AiKeyStatus[]>;
  ai_test_connection: (provider: ByokProvider) => Promise<string[]>;
  ai_usage: () => Promise<AiUsage>;
  ai_hosted_models: () => Promise<HostedModel[]>;
  /** Proxies the outer shell's `ai-event` / `ai-exit` listeners, like {@link terminal_subscribe}. */
  ai_subscribe: (onEvent: (payload: AiEventPayload) => void, onExit: (payload: AiExitPayload) => void) => () => void;
}

const terminalOutputHandlers = new Set<(payload: TerminalOutputPayload) => void>();
const terminalExitHandlers = new Set<(payload: TerminalExitPayload) => void>();
let terminalListenersReady: Promise<void> | null = null;

function ensureTerminalListeners(): void {
  if (terminalListenersReady) return;
  terminalListenersReady = Promise.all([
    listen<TerminalOutputPayload>("terminal-output", (event) => {
      terminalOutputHandlers.forEach((handler) => handler(event.payload));
    }),
    listen<TerminalExitPayload>("terminal-exit", (event) => {
      terminalExitHandlers.forEach((handler) => handler(event.payload));
    }),
  ]).then(() => undefined);
}

const aiEventHandlers = new Set<(payload: AiEventPayload) => void>();
const aiExitHandlers = new Set<(payload: AiExitPayload) => void>();
let aiListenersReady: Promise<void> | null = null;

function ensureAiListeners(): void {
  if (aiListenersReady) return;
  aiListenersReady = Promise.all([
    listen<AiEventPayload>("ai-event", (event) => {
      aiEventHandlers.forEach((handler) => handler(event.payload));
    }),
    listen<AiExitPayload>("ai-exit", (event) => {
      aiExitHandlers.forEach((handler) => handler(event.payload));
    }),
  ]).then(() => undefined);
}

const workflowRunHandlers = new Set<(payload: WorkflowRunEventPayload) => void>();
let workflowListenerReady: Promise<void> | null = null;

function ensureWorkflowListener(): void {
  if (workflowListenerReady) return;
  workflowListenerReady = listen<WorkflowRunEventPayload>("workflow-run-completed", (event) => {
    workflowRunHandlers.forEach((handler) => handler(event.payload));
  }).then(() => undefined);
}

const FOLDER_TOAST = "wiki-folder";
const FOLDER_GONE = /^Cannot (find|read) the wiki folder/;

/** TiddlyWiki's own alerts are not on screen here, so the shell says that the wiki folder is gone. */
const sayIfFolderIsGone = <T>(call: Promise<T>): Promise<T> =>
  call.catch((error: unknown) => {
    const message = String(error);
    if (FOLDER_GONE.test(message)) {
      toast.error(message, { id: FOLDER_TOAST, duration: Infinity });
    }
    throw error;
  });

/** The titles and reasons of the last report, so a retry neither redraws nor reopens a closed notice. */
let told = new Set<string>();
let notice = 0;
export const unsavedToast = () => `not-saved-${notice}`;

/** The notice goes. A new one needs an id of its own: with the old id it would go away too. */
const closeUnsaved = (id: string) => {
  if (id !== unsavedToast()) return;
  notice += 1;
  toast.dismiss(id);
};

/** The user closed the notice, and it shows again at the next retry. */
export const forgetUnsaved = () => {
  notice += 1;
  told.clear();
};

const sayUnsaved: TauriBridge["report_unsaved"] = (unsaved) => {
  const failed = unsaved.filter(([, reason]) => !FOLDER_GONE.test(reason));
  const news = failed.find(([title, reason]) => !told.has(title) || !told.has(reason));
  if (news) {
    const id = unsavedToast();
    toast.error("Your last changes are not saved", {
      id,
      onDismiss: () => closeUnsaved(id),
      description: `${news[1].replace(/\.?$/, ".")} Keep this window open: Tiddly tries again every few seconds.`,
      duration: Infinity,
      closeButton: true,
    });
  } else if (!failed.length && told.size) closeUnsaved(unsavedToast());
  told = new Set(failed.flat());
};

/** Lets the sync driver schedule a round soon after a local write (see `src/sync/SyncProvider.tsx`). */
const notifyLocalChange = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("tiddly:local-change"));
};

export const bridge: TauriBridge = {
  babel_settings_get: () => ipcBabelSettingsGet(),
  babel_trust_check: (block) => ipcBabelTrustCheck(block),
  babel_trust_grant: (block) => ipcBabelTrustGrant(block),
  babel_run: (request) => ipcBabelRun(request),
  babel_stop: (runId) => ipcBabelStop(runId),
  tw_get_status: async () => {
    console.info("[tiddly] tw_get_status →");
    try {
      const result = await ipcTwGetStatus();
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
      const result = await sayIfFolderIsGone(ipcTwGetSkinnyTiddlers());
      toast.dismiss(FOLDER_TOAST);
      console.info("[tiddly] tw_get_skinny_tiddlers ok", { count: result.length });
      return result;
    } catch (error) {
      console.error("[tiddly] tw_get_skinny_tiddlers err", error);
      throw error;
    }
  },
  tw_reload_wiki_store: () => ipcTwReloadWikiStore(),
  tw_get_tiddler: async (title) => {
    console.info("[tiddly] tw_get_tiddler →", title);
    try {
      const result = await ipcTwGetTiddler(title);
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
      const result = await sayIfFolderIsGone(ipcTwPutTiddler(title, fields));
      console.info("[tiddly] tw_put_tiddler ok", { title, savedPath: result.savedPath, revision: result.revision });
      notifyLocalChange();
      return result;
    } catch (error) {
      console.error("[tiddly] tw_put_tiddler err", { title, error });
      throw error;
    }
  },
  tw_delete_tiddler: async (title) => {
    console.info("[tiddly] tw_delete_tiddler →", title);
    try {
      await ipcTwDeleteTiddler(title);
      console.info("[tiddly] tw_delete_tiddler ok", title);
      notifyLocalChange();
    } catch (error) {
      console.error("[tiddly] tw_delete_tiddler err", title, error);
      throw error;
    }
  },
  tw_rename_tiddler: async (oldTitle, newTitle) => {
    console.info("[tiddly] tw_rename_tiddler →", oldTitle, "→", newTitle);
    try {
      const result = await ipcTwRenameTiddler(oldTitle, newTitle);
      console.info("[tiddly] tw_rename_tiddler ok", { newTitle, savedPath: result.savedPath });
      notifyLocalChange();
      return result;
    } catch (error) {
      console.error("[tiddly] tw_rename_tiddler err", { oldTitle, newTitle, error });
      throw error;
    }
  },
  report_unsaved: sayUnsaved,
  org_resolve_link: (link) => ipcOrgResolveLink(link),
  semantic_search: (query, limit = 25, debug = false) => ipcSemanticSearch(query, limit, debug),
  can_publish: () => supabase !== null && import.meta.env.MODE !== "web",
  anki_status: () => ipcAnkiStatus(),
  anki_decks: () => ipcAnkiDecks(),
  anki_due_cards: (deck) => ipcAnkiDueCards(deck),
  anki_card: (cardId) => ipcAnkiCard(cardId),
  anki_answer: (cardId, rating, stateToken, elapsedMs) => ipcAnkiAnswer(cardId, rating, stateToken, elapsedMs),
  anki_media: (filename) => ipcAnkiMedia(filename),
  cite_sources: () => ipcCiteSources(),
  cite_add_source: (path) => ipcCiteAddSource(path),
  cite_remove_source: (path) => ipcCiteRemoveSource(path),
  cite_library: () => ipcCiteLibrary(),
  cite_render: (groups, style, saved) => ipcCiteRender(groups, style, saved),
  cite_references: (keys) => ipcCiteReferences(keys),
  cite_styles: () => ipcCiteStyles(),
  zotero_status: () => ipcZoteroStatus(),
  zotero_search: (query) => ipcZoteroSearch(query),
  zotero_cayw: () => ipcZoteroCayw(),
  rag_index_status: () => ipcRagIndexStatus(),
  rag_reindex: (full = true) => ipcRagReindex(full),
  graph_index_status: () => ipcGraphIndexStatus(),
  graph_reindex: () => ipcGraphReindex(),
  graph_network: () => ipcGraphNetwork(),
  org_items: () => ipcOrgItems(),
  org_item_update: async (update) => {
    const item = await ipcOrgItemUpdate(update);
    notifyLocalChange();
    return item;
  },
  graph_node_detail: (title) => ipcGraphNodeDetail(title),
  history_list_versions: (title) => ipcHistoryListVersions(title),
  history_recent_activity: (limit) => ipcHistoryRecentActivity(limit),
  collab_members: () => ipcCollabMembers(),
  collab_wiki_invites: () => ipcCollabWikiInvites(),
  collab_invite: (email, role) => ipcCollabInvite(email, role),
  collab_cancel_invite: (id) => ipcCollabCancelInvite(id),
  collab_add_accepted: () => ipcCollabAddAccepted(),
  collab_remove_member: (userId) => ipcCollabRemoveMember(userId),
  sync_safety_number: (userId) => ipcSyncSafetyNumber(userId),
  sync_confirm_identity: (userId, number) => ipcSyncConfirmIdentity(userId, number),
  history_get_version: (title, versionId) => ipcHistoryGetVersion(title, versionId),
  history_rename: (from, to) => ipcHistoryRename(from, to),
  history_restore_version: async (title, versionId) => {
    console.info("[tiddly] history_restore_version →", { title, versionId });
    try {
      const result = await ipcHistoryRestoreVersion(title, versionId);
      console.info("[tiddly] history_restore_version ok", { title, versionId, revision: result.revision });
      notifyLocalChange();
      return result;
    } catch (error) {
      console.error("[tiddly] history_restore_version err", { title, versionId, error });
      throw error;
    }
  },
  workflow_run_now: (title) => ipcWorkflowRunNow(title),
  workflow_history: (title, limit) => ipcWorkflowHistory(title, limit),
  workflow_subscribe: (onRunCompleted) => {
    ensureWorkflowListener();
    workflowRunHandlers.add(onRunCompleted);
    return () => {
      workflowRunHandlers.delete(onRunCompleted);
    };
  },
  subwiki_list: () => ipcSubwikiList(),
  subwiki_add: (name, path) => ipcSubwikiAdd(name, path),
  subwiki_rename: (id, name) => ipcSubwikiRename(id, name),
  subwiki_configure: (id, name, path) => ipcSubwikiConfigure(id, name, path),
  subwiki_switch: (id) => ipcSubwikiSwitch(id),
  subwiki_delete: (id) => ipcSubwikiDelete(id),
  subwiki_move_tiddler: (fromId, toId, title, newTitle) => ipcSubwikiMoveTiddler(fromId, toId, title, newTitle),
  subwiki_export: (request) => ipcSubwikiExport(request),
  export_drawing_scenes: (subwikiIds) => ipcExportDrawingScenes(subwikiIds),
  save_drawing_export: (fileName, format, dataBase64) => ipcSaveDrawingExport(fileName, format, dataBase64),
  pick_folder: () => ipcPickFolder(),
  open_directory: (path) => ipcOpenDirectory(path),
  import_tiddler_files: (paths) => ipcImportTiddlerFiles(paths),
  pick_ics_files: () => ipcPickIcsFiles(),
  import_anki_deck:
    import.meta.env.MODE === "web" || isMobileUserAgent(navigator.userAgent)
      ? undefined
      : () => void window.dispatchEvent(new Event(IMPORT_ANKI_EVENT)),
  pick_bibliography_files: () => ipcPickBibliographyFiles(),
  calendar_open_url: (url) => ipcCalendarOpenUrl(url),
  has_browser: import.meta.env.MODE !== "web",
  has_ai: import.meta.env.MODE !== "web",
  // Runs in the shell, inside the click, so tiddly.app's pop-up blocker lets the tab open.
  open_url: (url) => {
    if (!/^(https?|mailto):/i.test(url)) return;
    if (import.meta.env.MODE === "web") window.open(url, "_blank", "noopener,noreferrer");
    else void openUrl(url);
  },
  browser_open: browserOpen,
  browser_place: browserPlace,
  browser_go: browserGo,
  browser_send: browserSend,
  browser_snapshot: browserSnapshot,
  browser_close: browserClose,
  browser_subscribe: (handler) => {
    const stop = listenInWindow<BrowserEvent>("browser-event", (event) => handler(event.payload));
    return () => void stop.then((unlisten) => unlisten());
  },
  calendar_export_ics_file: (fileName, contents) => ipcCalendarExportIcsFile(fileName, contents),
  pdf_export_annotated: (title, specs) => ipcPdfExportAnnotated(title, specs),
  pdf_sync_annotations: (title, specs, stamp) => ipcPdfSyncAnnotations(title, specs, stamp),
  docs_formats: () => ipcDocsFormats(),
  docs_render: (request, target) => ipcDocsRender(request, target),
  docs_export: (request, targets, folder, fileStem) => ipcDocsExport(request, targets, folder, fileStem),
  docs_save_data: (target, data, folder, fileStem) => ipcDocsSaveData(target, data, folder, fileStem),
  terminal_spawn: (provider, cwd, cols, rows) => ipcTerminalSpawn(provider, cwd, cols, rows),
  terminal_write: (sessionId, data) => ipcTerminalWrite(sessionId, data),
  terminal_resize: (sessionId, cols, rows) => ipcTerminalResize(sessionId, cols, rows),
  terminal_kill: (sessionId) => ipcTerminalKill(sessionId),
  terminal_subscribe: (onOutput, onExit) => {
    ensureTerminalListeners();
    terminalOutputHandlers.add(onOutput);
    terminalExitHandlers.add(onExit);
    return () => {
      terminalOutputHandlers.delete(onOutput);
      terminalExitHandlers.delete(onExit);
    };
  },
  ai_run: (request) => ipcAiRun(request),
  ai_cancel: (runId) => ipcAiCancel(runId),
  ai_provider_status: (provider) => ipcAiProviderStatus(provider),
  ai_set_key: (provider, key, baseUrl) => ipcAiSetKey(provider, key, baseUrl),
  ai_clear_key: (provider) => ipcAiClearKey(provider),
  ai_key_status: () => ipcAiKeyStatus(),
  ai_test_connection: (provider) => ipcAiTestConnection(provider),
  ai_usage: () => ipcAiUsage(),
  ai_hosted_models: () => ipcAiHostedModels(),
  ai_subscribe: (onEvent, onExit) => {
    ensureAiListeners();
    aiEventHandlers.add(onEvent);
    aiExitHandlers.add(onExit);
    return () => {
      aiEventHandlers.delete(onEvent);
      aiExitHandlers.delete(onExit);
    };
  },
};

// Citations are desktop only. Without these, the editor opens no `[@` menu and draws no citation chips.
if (import.meta.env.MODE === "web") {
  const web: Partial<TauriBridge> = bridge;
  delete web.cite_library;
  delete web.cite_render;
}

declare global {
  interface Window {
    __TW_TAURI_BRIDGE__?: TauriBridge;
  }
}

export function installTauriBridge() {
  (window as Window & { __TW_TAURI_BRIDGE__?: unknown }).__TW_TAURI_BRIDGE__ = bridge;
}

export function removeTauriBridge() {
  console.info("[tiddly] removeTauriBridge");
  delete window.__TW_TAURI_BRIDGE__;
}
