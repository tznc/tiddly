import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

import { tauriInvoke } from "./tauri-invoke";

import type {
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
  ExportSubwikiRequest,
  ExportSubwikiResponse,
  GraphIndexStatus,
  GraphNetworkResponse,
  GraphNodeDetailResponse,
  HistoryActivityEntry,
  HistoryVersionSummary,
  ImportTiddlerFilesResult,
  MarkdownStorageState,
  OrgItem,
  OrgItemUpdate,
  PluginBootState,
  PluginReview,
  CatalogEntry,
  RegistryListing,
  PluginList,
  RagIndexStatus,
  RagReindexResponse,
  SemanticSearchResponse,
  SubwikiListResponse,
  SubwikiRecord,
  TwFields,
  TwPutTiddlerResult,
  TwStatus,
  WorkflowRunRecord,
  ZoteroStatus,
} from "./types";
import type { AnnotSpec } from "../wiki/plugins/tiddly-pdf/writeback-core";

export type * from "./types";

function tauriWindowLabelForInvoke(): string | undefined {
  try {
    return WebviewWindow.getCurrent().label;
  } catch {
    return undefined;
  }
}

/** Resolves the desktop shell wiki window; NAPI / Vitest fall back to `main`. */
export const windowLabel = () => tauriWindowLabelForInvoke() ?? "main";

function withWindowLabel(args: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...args,
    windowLabel: windowLabel(),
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

export const getSharedAppState = () => tauriInvoke<SharedAppState>("get_shared_app_state", withWindowLabel());

export const openDesktopWiki = (path: string) =>
  tauriInvoke<SharedAppState>("open_desktop_wiki", withWindowLabel({ path: path }));

export const openDesktopPath = (path: string) =>
  tauriInvoke<SharedAppState>("open_desktop_path", withWindowLabel({ path }));

/** Closing the window, quitting and Window > Reload wait for the page to save. */
export type Leave = "close" | "reload";

export const leaveWindow = (asked: Leave) => tauriInvoke<void>("leave_window", { asked });

export const stayInWindow = () => tauriInvoke<void>("stay_in_window");

export const openRecentWiki = (id: string) => tauriInvoke<SharedAppState>("open_recent_wiki", withWindowLabel({ id }));

export const listMobileWikis = () => tauriInvoke<WikiSummary[]>("list_mobile_wikis");

export const createMobileWiki = (name: string) =>
  tauriInvoke<SharedAppState>("create_mobile_wiki", withWindowLabel({ name }));

export const switchWiki = (id: string) => tauriInvoke<SharedAppState>("switch_wiki", withWindowLabel({ id }));

/** Opens the local folder synced to a remote wiki (tiddly://wiki/<id>). */
export const openSyncedWiki = (remoteWikiId: string) =>
  tauriInvoke<SharedAppState>("open_synced_wiki", withWindowLabel({ remoteWikiId }));

/** --- TiddlyWiki sync / host bridge IPC -------------------------------- */

export const twGetStatus = () => tauriInvoke<TwStatus>("tw_get_status", withWindowLabel());

export const twGetSkinnyTiddlers = () => tauriInvoke<TwFields[]>("tw_get_skinny_tiddlers", withWindowLabel());

/** What loading the wiki did about files that share a title. */
export const wikiFileWarnings = () => tauriInvoke<string[]>("wiki_file_warnings", withWindowLabel());

export const twReloadWikiStore = () => tauriInvoke<void>("tw_reload_wiki_store", withWindowLabel());

export const twGetTiddler = (title: string) => tauriInvoke<TwFields>("tw_get_tiddler", withWindowLabel({ title }));

export const twPutTiddler = (title: string, fields: TwFields) =>
  tauriInvoke<TwPutTiddlerResult>("tw_put_tiddler", withWindowLabel({ title, fields }));

export const twDeleteTiddler = (title: string) => tauriInvoke<void>("tw_delete_tiddler", withWindowLabel({ title }));

export const twRenameTiddler = (oldTitle: string, newTitle: string) =>
  tauriInvoke<TwPutTiddlerResult>("tw_rename_tiddler", withWindowLabel({ oldTitle, newTitle }));

/** Imports dropped `.tid` / `.json` tiddler files (e.g. from a drag-and-drop) into the active wiki. */
export const importTiddlerFiles = (paths: string[]) =>
  tauriInvoke<ImportTiddlerFilesResult>("import_tiddler_files", withWindowLabel({ paths }));

/** Every tiddler of the active wiki with all fields, for building a pub.tiddly.app site. */
export const publishTiddlers = () => tauriInvoke<TwFields[]>("publish_tiddlers", withWindowLabel({}));

export interface PublishFile {
  url: string;
  body: string;
  contentType: string;
  /** Upload the image this tiddler holds instead of `body`. */
  tiddler?: string;
}

/** PUTs a built site to presigned R2 URLs; poll {@link publishUploadProgress} meanwhile. */
export const publishUpload = (files: PublishFile[]) => tauriInvoke<void>("publish_upload", withWindowLabel({ files }));

export const publishUploadProgress = () => tauriInvoke<{ done: number; total: number }>("publish_upload_progress");

/** Reads a dropped Obsidian `.canvas` file's text; refuses any other kind of file. */
export const readCanvasFile = (path: string) => tauriInvoke<string>("read_canvas_file", { path });

/** Base64 of a file dropped on the plugin workshop. Rejects other file types and large files. */
export const readPluginAssetFile = (path: string) => tauriInvoke<string>("read_plugin_asset_file", { path });

/** Plugin tiddlers in the wiki folder and every plugin title marked disabled. */
export const listPlugins = () => tauriInvoke<PluginList>("list_plugins", withWindowLabel({}));

/** Approved packs to preload, pending packs, and titles to boot disabled. */
export const pluginBootState = () => tauriInvoke<PluginBootState>("plugin_boot_state", withWindowLabel({}));

/** A plugin pack's fields to review, with the hash to pass to {@link approvePlugin}. */
export const pluginReview = (title: string) => tauriInvoke<PluginReview>("plugin_review", withWindowLabel({ title }));

/** Approves the plugin content with this hash; refused if the pack changed since. Applies the next time the wiki boots. */
export const approvePlugin = (title: string, hash: string) =>
  tauriInvoke<void>("approve_plugin", withWindowLabel({ title, hash }));

/** Downloads a plugin pack in the format of the desktop's `export_plugin`. */
const downloadPlugin = async (title: string) => {
  const { bag: _bag, revision: _revision, ...pack } = await twGetTiddler(title);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify([pack], null, 2)], { type: "application/json" }));
  link.download = `${title.split("/").pop()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  return link.download;
};

/** Saves a plugin pack as a `.json` file: a path the user picks (null if cancelled), or a download on the web. */
export const exportPlugin = (title: string) => {
  if (import.meta.env.MODE === "web") return downloadPlugin(title);
  return tauriInvoke<string | null>("export_plugin", withWindowLabel({ title }));
};

export type BabelLang = "sh" | "bash" | "python" | "node";

export type BabelRunRequest = {
  /** Tiddler holding the block (run log). */
  title: string;
  lang: BabelLang;
  /** Raw header args; part of the trust hash. */
  headerArgs: string;
  /** Code with `:var` values already expanded. */
  code: string;
  dir?: string;
  timeoutMs?: number;
};

export type BabelRunResponse = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
};

/** Runs a code block with a local interpreter in the wiki folder. Desktop only; refused unless allowed on this device. */
export const babelRun = (request: BabelRunRequest) =>
  tauriInvoke<BabelRunResponse>("babel_run", withWindowLabel({ request }));

export type BabelSettings = { enabled: boolean };

/** Whether code blocks may run on this device (off by default, never synced). */
export const babelSettingsGet = () => tauriInvoke<BabelSettings>("babel_settings_get");

export const babelSettingsSet = (enabled: boolean) => tauriInvoke<BabelSettings>("babel_settings_set", { enabled });

export type BabelBlockRef = { title: string; lang: string; headerArgs: string; code: string };

export type BabelTrust = { hash: string; trusted: boolean };

/** Whether this device trusts the block as written; the hash is computed in Rust. */
export const babelTrustCheck = (block: BabelBlockRef) =>
  tauriInvoke<BabelTrust>("babel_trust_check", withWindowLabel({ block }));

/** Trusts the block as written; any edit asks again. */
export const babelTrustGrant = (block: BabelBlockRef) =>
  tauriInvoke<BabelTrust>("babel_trust_grant", withWindowLabel({ block }));

export type BabelRunRecord = {
  title: string;
  hash: string;
  lang: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  ranAt: string;
};

/** Run log for the current wiki, newest first. */
export const babelRunsList = (title?: string, limit?: number) =>
  tauriInvoke<BabelRunRecord[]>("babel_runs_list", withWindowLabel({ title, limit }));

/** Plugins in the registry, newest first; `query` matches name or description. Needs sign-in. */
export const registrySearch = (query: string) => tauriInvoke<RegistryListing[]>("registry_search", { query });

/** Downloads a registry plugin into the wiki; it waits for review. Resolves with its title. */
export const registryInstall = (slug: string) => tauriInvoke<string>("registry_install", withWindowLabel({ slug }));

/** First-party plugins and themes from the pinned catalog. No sign-in needed. */
export const catalogList = () => tauriInvoke<CatalogEntry[]>("catalog_list");

/** Downloads a catalog pack, checks its SHA-256, and saves it pending review. Resolves with its title. */
export const catalogInstall = (id: string) => tauriInvoke<string>("catalog_install", withWindowLabel({ id }));

/** Publishes a user plugin's current content to the registry. Confirm with the user first. */
export const registryPublish = (title: string) =>
  tauriInvoke<{ slug: string; version: string }>("registry_publish", withWindowLabel({ title }));

/** Answers the app's agent tool call `id` (see `plugin-tool-request`). */
export const pluginToolReply = (id: number, result: unknown, error: string | null) =>
  tauriInvoke<void>("plugin_tool_reply", { id, result, error });

/** Marks a plugin disabled or enabled. Applies the next time the wiki boots. */
export const setPluginDisabled = (title: string, disabled: boolean) =>
  tauriInvoke<void>("set_plugin_disabled", withWindowLabel({ title, disabled }));

/** Whether the open wiki stores notes as `.md` files when they convert cleanly. */
export const getMarkdownStorage = () => tauriInvoke<MarkdownStorageState>("get_markdown_storage", withWindowLabel({}));

/** Turns Markdown storage on or off. Notes change format the next time they are saved. */
export const setMarkdownStorage = (enabled: boolean) =>
  tauriInvoke<MarkdownStorageState>("set_markdown_storage", withWindowLabel({ enabled }));

/** Every heading of every `.org` file in the open wiki. */
export const orgItems = () => tauriInvoke<OrgItem[]>("org_items", withWindowLabel({}));

/** Sets a heading's TODO keyword, priority or planning dates by patching its `.org` file. */
export const orgItemUpdate = (update: OrgItemUpdate) =>
  tauriInvoke<OrgItem>("org_item_update", withWindowLabel({ update }));

/** Resolves an Org `id:` or `denote:` link to `Title` or `Title#Heading`; null when unknown. */
export const orgResolveLink = (link: string) =>
  tauriInvoke<string | null>("org_resolve_link", withWindowLabel({ link }));

export const semanticSearch = (query: string, limit = 25, debug = false) =>
  tauriInvoke<SemanticSearchResponse>("semantic_search", withWindowLabel({ query, limit, debug }));

export const ankiStatus = () => tauriInvoke<AnkiStatus>("anki_status");

export const ankiDecks = () => tauriInvoke<AnkiDeck[]>("anki_decks");

export const ankiDueCards = (deck: string) => tauriInvoke<string[]>("anki_due_cards", { deck });

export const ankiCard = (cardId: string) => tauriInvoke<AnkiCard>("anki_card", { cardId });

export const ankiAnswer = (cardId: string, rating: AnkiRating, stateToken: string, elapsedMs: number) =>
  tauriInvoke<void>("anki_answer", { cardId, rating, stateToken, elapsedMs });

export const ankiMedia = (filename: string) => tauriInvoke<string>("anki_media", { filename });

/** --- Citations (tiddly-cite; shell commands, not syncadaptor ones) --------- */

export const citeSources = () => tauriInvoke<CiteSourceStatus[]>("cite_sources", withWindowLabel());

export const citeAddSource = (path: string) =>
  tauriInvoke<CiteSourceStatus[]>("cite_add_source", withWindowLabel({ path }));

export const citeRemoveSource = (path: string) =>
  tauriInvoke<CiteSourceStatus[]>("cite_remove_source", withWindowLabel({ path }));

export const citeLibrary = () => tauriInvoke<CslItem[]>("cite_library", withWindowLabel());

/**
 * `style` is a bundled style id (see `citeStyles`) or a `.csl` file path; APA 7 when omitted.
 * `saved` are CSL items kept in `@key` tiddlers, used for keys no source can supply right now.
 */
export const citeRender = (groups: CiteItem[][], style?: string, saved?: CslItem[]) =>
  tauriInvoke<CiteRendered>("cite_render", withWindowLabel({ groups, style: style ?? null, saved: saved ?? null }));

export const citeReferences = (keys: string[]) =>
  tauriInvoke<CiteReferences>("cite_references", withWindowLabel({ keys }));

export const citeStyles = () => tauriInvoke<CiteStyle[]>("cite_styles");
/** --- Zotero on this computer (tiddly-cite; local API + Better BibTeX) ------ */

export const zoteroStatus = () => tauriInvoke<ZoteroStatus>("zotero_status");

/** CSL-JSON items whose `id` is the citation key. */
export const zoteroSearch = (query: string) =>
  tauriInvoke<{ id: string; [field: string]: unknown }[]>("zotero_search", { query });

/** Opens Zotero's picker; resolves to Pandoc citation text such as `[@a; @b]`, or "" if cancelled. */
export const zoteroCayw = () => tauriInvoke<string>("zotero_cayw");

export const ragIndexStatus = () => tauriInvoke<RagIndexStatus>("rag_index_status", withWindowLabel());

export const ragReindex = (full = true) => tauriInvoke<RagReindexResponse>("rag_reindex", withWindowLabel({ full }));

export const graphIndexStatus = () => tauriInvoke<GraphIndexStatus>("graph_index_status", withWindowLabel());

export const graphReindex = () => tauriInvoke<GraphIndexStatus>("graph_reindex", withWindowLabel());

export const graphNetwork = () => tauriInvoke<GraphNetworkResponse>("graph_network", withWindowLabel());

export const graphNodeDetail = (title: string) =>
  tauriInvoke<GraphNodeDetailResponse>("graph_node_detail", withWindowLabel({ title }));

/** --- Version history (SQLite tiddler snapshots) ----------------------- */

export const historyRecentActivity = (limit: number) =>
  tauriInvoke<HistoryActivityEntry[]>("history_recent_activity", withWindowLabel({ limit }));
export const historyListVersions = (title: string) =>
  tauriInvoke<HistoryVersionSummary[]>("history_list_versions", withWindowLabel({ title }));

export const historyGetVersion = (title: string, versionId: number) =>
  tauriInvoke<TwFields>("history_get_version", withWindowLabel({ title, versionId }));

export const historyRestoreVersion = (title: string, versionId: number) =>
  tauriInvoke<TwPutTiddlerResult>("history_restore_version", withWindowLabel({ title, versionId }));

/** --- Workflow engine (run history is Rust/SQLite-owned; definitions are ordinary tiddlers) --- */

/** Lets interval, daily and on-save workflows run, or stops them. Off until the shell calls this. */
export const setWorkflowsEnabled = (enabled: boolean) => tauriInvoke<void>("set_workflows_enabled", { enabled });

export const workflowRunNow = (title: string) =>
  tauriInvoke<WorkflowRunRecord>("workflow_run_now", withWindowLabel({ title }));

export const workflowHistory = (title?: string, limit = 50) =>
  tauriInvoke<WorkflowRunRecord[]>("workflow_history", withWindowLabel({ title: title ?? null, limit }));

export const subwikiList = () => tauriInvoke<SubwikiListResponse>("subwiki_list", withWindowLabel());

export const subwikiAdd = (name: string, path: string) =>
  tauriInvoke<SubwikiRecord>("subwiki_add", withWindowLabel({ name, path }));

export const subwikiRename = (id: string, name: string) =>
  tauriInvoke<SubwikiRecord>("subwiki_rename", withWindowLabel({ id, name }));

export const subwikiConfigure = (id: string, name: string, path: string) =>
  tauriInvoke<SubwikiRecord>("subwiki_configure", withWindowLabel({ id, name, path }));

export const subwikiSwitch = (id?: string | null) =>
  tauriInvoke<void>("subwiki_switch", withWindowLabel({ id: id ?? null }));

export const subwikiDelete = (id: string) => tauriInvoke<void>("subwiki_delete", withWindowLabel({ id }));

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
      drawingSvgs: request?.drawingSvgs ?? {},
    }),
  );

/** Native Save dialog for a drawing's PNG/SVG export; resolves to the saved path, or null if cancelled. */
export const saveDrawingExport = (fileName: string, format: "png" | "svg", dataBase64: string) =>
  tauriInvoke<string | null>("save_drawing_export", { fileName, format, dataBase64 });

export const exportDrawingScenes = (subwikiIds: string[]) =>
  tauriInvoke<string[]>("export_drawing_scenes", withWindowLabel({ subwikiIds }));

export const pickFolder = () => tauriInvoke<string | null>("pick_folder");

/** Desktop only. The window shows this note of the wiki that is open here, and nothing else. */
export const openNoteWindow = (title: string) => tauriInvoke<void>("open_note_window", { title });

export const openDirectory = (path: string) => tauriInvoke<void>("open_directory", { path });

/** --- Calendar (tiddly-calendar) --------------------------------------- */

/** Native multi-file picker filtered to `.ics`. Empty array if cancelled. */
export const pickIcsFiles = () => tauriInvoke<string[]>("pick_ics_files");

/** Native file dialog for tiddly-cite library files; `[]` when cancelled. */
export const pickBibliographyFiles = () => tauriInvoke<string[]>("pick_bibliography_files");

/** Opens an `https://` URL in the system browser (e.g. Google Calendar "quick add"). */
export const calendarOpenUrl = (url: string) => tauriInvoke<void>("calendar_open_url", { url });

/** --- Calendar sync (`src-tauri/src/calendar_commands.rs`) --------------- */

export type CalendarProvider = "google" | "microsoft" | "icloud";

export interface LinkedCalendar {
  id: number;
  accountId: string;
  remoteId: string;
  /** The value of the Calendar field on its event notes. */
  name: string;
  writable: boolean;
  lastSynced: string | null;
  error: string | null;
  signedOut: boolean;
  /** Set when a sync waits for the user, with the number of notes or events it is about. */
  question: { ask: "deleteNotes" | "deleteEvents" | "sendNotes"; count: number } | null;
  /** Events that were not sent, with the reason. */
  problems: string[];
}

export interface CalendarSyncStatus {
  /** The services that this build can sign in to. */
  providers: CalendarProvider[];
  accounts: { id: string; provider: CalendarProvider; label: string }[];
  /** The calendars linked to the open wiki. */
  calendars: LinkedCalendar[];
  wikiIsSynced: boolean;
}

export interface AccountCalendar {
  id: string;
  name: string;
  writable: boolean;
}

export const calendarSyncStatus = () => tauriInvoke<CalendarSyncStatus>("calendar_sync_status", withWindowLabel());

/** Google and Microsoft sign in in the browser; this resolves once the user has finished there. */
export const calendarSyncSignIn = (provider: CalendarProvider, email?: string, password?: string) =>
  tauriInvoke<void>("calendar_sync_sign_in", { provider, email, password });

export const calendarSyncCancelSignIn = () => tauriInvoke<void>("calendar_sync_cancel_sign_in");

export const calendarSyncSignOut = (accountId: string) => tauriInvoke<void>("calendar_sync_sign_out", { accountId });

export const calendarSyncCalendars = (accountId: string) =>
  tauriInvoke<AccountCalendar[]>("calendar_sync_calendars", { accountId });

export const calendarSyncLink = (accountId: string, remoteId: string, name: string, writable: boolean) =>
  tauriInvoke<void>("calendar_sync_link", withWindowLabel({ accountId, remoteId, name, writable }));

export const calendarSyncUnlink = (id: number) => tauriInvoke<void>("calendar_sync_unlink", { id });

/** Syncs one calendar, or all of the open wiki when `id` is null. `agreed` is the question the user said yes to. */
export const calendarSyncNow = (id: number | null, agreed: LinkedCalendar["question"]) =>
  tauriInvoke<void>("calendar_sync_now", withWindowLabel({ id, agreed }));

/** --- Web browser (tiddly-browser) --------------------------------------- */

/** In CSS pixels of the shell's page. */
export type BrowserBounds = { x: number; y: number; width: number; height: number };

/** What a page in the browser view does, sent as `browser-event`. */
export type BrowserEvent =
  | { type: "loading" | "loaded"; url: string }
  | { type: "title"; title: string }
  /** `text` is whatever the page posted, so it is not trusted. `url` is where it runs. */
  | { type: "message"; url: string; text: string };

/** Shows a live web page over the window. `script` runs in each page first. */
export const browserOpen = (url: string, bounds: BrowserBounds, script: string) =>
  tauriInvoke<void>("browser_open", { url, bounds, script });

/** Moves the page, or hides it when `bounds` is null. */
export const browserPlace = (bounds: BrowserBounds | null) => tauriInvoke<void>("browser_place", { bounds });

export const browserGo = (to: "back" | "forward" | "reload") => tauriInvoke<void>("browser_go", { to });

/** Hands a message to the script that `browserOpen` put in the page. */
export const browserSend = (message: unknown) => tauriInvoke<void>("browser_send", { message });

/** A base64 PNG of the visible part of the page. */
export const browserSnapshot = () => tauriInvoke<string>("browser_snapshot");

export const browserClose = () => tauriInvoke<void>("browser_close");

/** Writes a single-event `.ics` to a temp file and opens it with the OS default handler. */
export const calendarExportIcsFile = (fileName: string, contents: string) =>
  tauriInvoke<string>("calendar_export_ics_file", { fileName, contents });

/** --- PDF annotation write-back (`tiddly-pdf`; specs from `writeback-core.ts`) --- */

/** Saves an annotated copy through a Save dialog; resolves to its path, or null if cancelled. */
export const pdfExportAnnotated = (title: string, specs: AnnotSpec[]) =>
  tauriInvoke<string | null>("pdf_export_annotated", { title, specs });

/** Writes the annotations into the stored PDF tiddler, stamping `tiddly-pdf-written` with `stamp`. */
export const pdfSyncAnnotations = (title: string, specs: AnnotSpec[], stamp: string) =>
  tauriInvoke<void>("pdf_sync_annotations", { title, specs, stamp });
/** --- Documents (tiddly-docs) ------------------------------------------- */

/** One section of a document; `format` is a Weavon reader (`json` = Pandoc AST). */
export type DocSection = { title?: string | null; format: string; source: string };
export type DocRequest = { title?: string | null; authors?: string[]; sections: DocSection[] };
export type DocTarget = { id: string; extension: string };
export type DocExportResult = { target: string; path: string | null; error: string | null };

export const docsFormats = () => tauriInvoke<DocTarget[]>("docs_formats");

/** Renders a text target, e.g. `html` for the live preview. */
export const docsRender = (request: DocRequest, target: string) =>
  tauriInvoke<string>("docs_render", { request, target });

/** Writes `<fileStem>.<ext>` per target into `folder`. Failed targets carry `error`. */
export const docsExport = (request: DocRequest, targets: string[], folder: string, fileStem: string) =>
  tauriInvoke<DocExportResult[]>("docs_export", { request, targets, folder, fileStem });

/** Writes `data`, a note's fields as `tid`, `json` or `csv`, to `<fileStem>.<target>` in `folder`. */
export const docsSaveData = (target: string, data: string, folder: string, fileStem: string) =>
  tauriInvoke<DocExportResult>("docs_save_data", { target, data, folder, fileStem });

/** --- Embedded AI agent terminals (portable-pty backed) ------------------------- */

export type AgentProvider = "cursor" | "claude" | "codex";

export interface TerminalSessionInfo {
  sessionId: string;
  provider: AgentProvider;
  cwd: string;
}

export const terminalSpawn = (provider: AgentProvider, cwd: string, cols: number, rows: number) =>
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

export const terminalKill = (sessionId: string) => tauriInvoke<void>("terminal_kill", { sessionId });

export const terminalList = () => tauriInvoke<TerminalSessionInfo[]>("terminal_list");

/** --- AI runs: the user's coding-agent CLI login, or direct API calls with their own key (src-tauri/src/ai.rs) --- */

/** `claude` / `codex` use the CLI login; the rest call the provider API with a BYOK key and need `model`. */
export type AiProvider = "claude" | "codex" | ByokProvider | "hosted";

export interface AiRunRequest {
  provider: AiProvider;
  cwd: string;
  prompt: string;
  resumeSessionId?: string;
  model?: string;
  systemPrompt?: string;
  chatTools?: boolean;
}

export type AiEvent =
  | { kind: "started"; providerSessionId: string; model: string | null }
  | { kind: "textDelta"; text: string }
  | { kind: "toolUse"; id: string; name: string; input: unknown }
  | { kind: "toolResult"; toolUseId: string; isError: boolean }
  | { kind: "done"; result: string; isError: boolean; providerSessionId: string | null; costUsd: number | null }
  /** Hosted runs: free-plan tokens left (`null` = no ceiling), or a refusal that needs an upgrade. */
  | { kind: "quota"; remaining: number | null; upgradeRequired: boolean };

export interface AiProviderStatus {
  available: boolean;
  version: string | null;
  error: string | null;
}

export const aiRun = (request: AiRunRequest) => tauriInvoke<{ runId: string }>("ai_run", { request });

export const aiCancel = (runId: string) => tauriInvoke<void>("ai_cancel", { runId });

export const aiProviderStatus = (provider: AiProvider) =>
  tauriInvoke<AiProviderStatus>("ai_provider_status", { provider });

/** Bring-your-own-key providers. Keys stay in the OS keychain (src-tauri/src/ai_keys.rs). */
export type ByokProvider = "anthropic" | "openai" | "openrouter" | "custom";

export interface AiKeyStatus {
  provider: ByokProvider;
  configured: boolean;
  baseUrl: string | null;
}

export const aiSetKey = (provider: ByokProvider, key: string, baseUrl?: string) =>
  tauriInvoke<void>("ai_set_key", { provider, key, baseUrl });

export const aiClearKey = (provider: ByokProvider) => tauriInvoke<void>("ai_clear_key", { provider });

export const aiKeyStatus = () => tauriInvoke<AiKeyStatus[]>("ai_key_status");

/** Lists the provider's model ids with the saved key; fails with the provider's error. */
export const aiTestConnection = (provider: ByokProvider) => tauriInvoke<string[]>("ai_test_connection", { provider });

/** Hosted models via the `ai-proxy` Edge Function; needs the Supabase sign-in. */
/** This billing month's hosted AI; billing is managed on the web dashboard. */
export interface AiUsage {
  plan: "free" | "sync" | "pro";
  usedTokens: number;
  /** Charged this month, before included credit and tax. */
  billedUsd: number;
  /** `null` on the free plan. */
  spendLimitUsd: number | null;
  includedUsd: number;
  /** The next billing date (RFC 3339); `null` on the free plan. */
  resetsAt: string | null;
}

/** USD per million tokens; a cache price is `null` when the provider does not charge it. */
export interface TokenPrices {
  input: number;
  output: number;
  cacheWrite: number | null;
  cacheRead: number | null;
}

export interface HostedModel {
  id: string;
  provider: string;
  /** The lowest plan that may use the model. */
  tier: "sync" | "pro";
  /** The user's plan cannot use it: every model on the free plan, `pro` models on Sync. */
  locked: boolean;
  /** The provider's list price. */
  list: TokenPrices;
  /** What Tiddly bills: the list price with the markup. */
  tiddly: TokenPrices;
}

export const aiUsage = () => tauriInvoke<AiUsage>("ai_usage");

export const aiHostedModels = () => tauriInvoke<HostedModel[]>("ai_hosted_models");

/** --- Cross-device sync (shell commands; `src-tauri/src/sync_commands.rs`) ------- */

export interface SyncAuth {
  projectUrl: string;
  apiKey: string;
  accessToken: string;
}

export interface SyncStatus {
  signedIn: boolean;
  /** This device holds the user's secret key. */
  keysReady: boolean;
  /** Remote wiki the open wiki syncs with, if any. */
  linkedWikiId: string | null;
  /** Local changes not yet pushed. */
  pending: number;
  /** Free plan: when the next hourly sync round may start (RFC 3339). */
  nextRoundAt: string | null;
  /** Free plan: this wiki's place among wikis waiting for a round (1 = next). */
  queuePosition: number | null;
}

export interface SyncReport {
  pushed: number;
  pulled: number;
  /** Server rows that could not be decrypted, recorded and skipped. */
  skipped: number;
  /** Local changes too large to upload, kept on this device. */
  rejected: number;
  /** The member is a viewer: nothing was pushed. */
  viewOnly?: boolean;
}

export type SyncErrorCode =
  | "payment_required"
  | "wiki_limit"
  | "rate_limited"
  | "quota_exceeded"
  | "stale_key"
  | "unauthorized"
  | "keys_missing"
  | "keys_exist"
  | "not_linked"
  | "network"
  | "corrupt"
  | "update_required"
  | "identity_changed"
  | "key_log_mismatch"
  | "local";

const SYNC_ERROR_CODES = new Set<string>([
  "payment_required",
  "wiki_limit",
  "rate_limited",
  "quota_exceeded",
  "stale_key",
  "unauthorized",
  "keys_missing",
  "keys_exist",
  "not_linked",
  "network",
  "corrupt",
  "update_required",
  "identity_changed",
  "key_log_mismatch",
  "local",
]);

/** Sync commands reject with `"<code>: <message>"`; returns the code, or `null`. */
export const syncErrorCode = (error: unknown): SyncErrorCode | null => {
  const text = error instanceof Error ? error.message : String(error);
  const code = text.split(":", 1)[0];
  return SYNC_ERROR_CODES.has(code) ? (code as SyncErrorCode) : null;
};

/** Pass the current Supabase session on sign-in and token refresh; `null` on sign-out. */
export const syncSetAuth = (auth: SyncAuth | null) => tauriInvoke<void>("sync_set_auth", { auth });

/** Explicit sign-out: also removes the sync secret key from this device. */
export const syncSignOut = () => tauriInvoke<void>("sync_sign_out");

export const syncStatus = () => tauriInvoke<SyncStatus>("sync_status", withWindowLabel());

/** First device: creates the user's keys. Resolves to the recovery key, to show once. */
export const syncSetupKeys = () => tauriInvoke<string>("sync_setup_keys");

/** Further devices: recovers the user's keys with the recovery key. */
export const syncRestoreKeys = (recoveryKey: string) => tauriInvoke<void>("sync_restore_keys", { recoveryKey });

/** New device: asks to be linked by a device that already syncs. Resolves to the code to show. */
export const syncRequestLink = () => tauriInvoke<string>("sync_request_link");

/** New device: resolves to true once a linked device approved it. */
export const syncFinishLink = () => tauriInvoke<boolean>("sync_finish_link");

/** Linked device: approves the new device showing `code`. */
export const syncApproveLink = (code: string) => tauriInvoke<void>("sync_approve_link", { code });

/** One of this account's linked devices (`DeviceInfo` in `sync/session.rs`). */
export interface LinkedDevice {
  id: string;
  kind: "device" | "recovery";
  createdAt: string;
  thisDevice: boolean;
}

/** This account's linked devices, the recovery key included. */
export const syncListDevices = () => tauriInvoke<LinkedDevice[]>("sync_list_devices");

/** Unlinks a device and rotates the keys of every wiki it could read. */
export const syncUnlinkDevice = (id: string) => tauriInvoke<void>("sync_unlink_device", { id });

/** The safety number to compare with another account, in person or over another channel. */
export const syncSafetyNumber = (userId: string) => tauriInvoke<string>("sync_safety_number", { userId });

/** Trusts another account's current identity after comparing safety numbers. */
export const syncConfirmIdentity = (userId: string, number: string) =>
  tauriInvoke<string | null>("sync_confirm_identity", { userId, number });

/** --- Collaboration (shell commands; `collab_*` in `src-tauri/src/sync_commands.rs`) --- */

export type CollabRole = "owner" | "editor" | "viewer";

/** A member of the open wiki, as members see each other (`wiki_member_directory`). */
export interface CollabMember {
  userId: string;
  role: CollabRole;
  /** The sign-in provider's name, or the email when it gave none. */
  displayName: string;
  email: string;
  isMe: boolean;
}

/** An open invite to the open wiki. */
export interface CollabWikiInvite {
  id: string;
  email: string;
  role: CollabRole;
  /** Accepted, waiting for the owner's app to share the key. */
  accepted: boolean;
  /** The account that accepted. */
  acceptedBy: string | null;
}

/** An invite addressed to the signed-in account. */
export interface CollabMyInvite {
  id: string;
  wikiId: string;
  role: CollabRole;
  invitedByEmail: string;
  accepted: boolean;
}

/** Another member's presence, opened and checked by `collab_open_presence`. */
export interface CollabPresencePeer {
  userId: string;
  deviceId: string;
  atMs: number;
  /** The JSON the sender sealed. */
  state: string;
}

/** Seals this device's presence JSON for the open wiki's realtime channel. */
export const collabSealPresence = (presence: string) =>
  tauriInvoke<string>("collab_seal_presence", withWindowLabel({ presence }));
export const collabOpenPresence = (sealed: string) =>
  tauriInvoke<CollabPresencePeer>("collab_open_presence", withWindowLabel({ sealed }));
export const collabMembers = () => tauriInvoke<CollabMember[]>("collab_members", withWindowLabel());
export const collabWikiInvites = () => tauriInvoke<CollabWikiInvite[]>("collab_wiki_invites", withWindowLabel());
export const collabInvite = (email: string, role: "editor" | "viewer") =>
  tauriInvoke<string>("collab_invite", withWindowLabel({ email, role }));
export const collabCancelInvite = (id: string) => tauriInvoke<void>("collab_cancel_invite", { id });
export interface CollabSharedKey {
  added: number;
  /** Accounts left out because their safety number changed. */
  changed: string[];
}

/** Owner: shares the key with everyone who accepted. */
export const collabAddAccepted = () => tauriInvoke<CollabSharedKey>("collab_add_accepted", withWindowLabel());
/** Owner: removes a member and rotates the wiki key. */
export const collabRemoveMember = (userId: string) =>
  tauriInvoke<void>("collab_remove_member", withWindowLabel({ userId }));
export const collabMyInvites = () => tauriInvoke<CollabMyInvite[]>("collab_my_invites");
export const collabAcceptInvite = (id: string) => tauriInvoke<void>("collab_accept_invite", { id });

/** Creates a remote wiki for the open wiki and queues all its tiddlers. Returns its id. */
export const syncEnable = () => tauriInvoke<string>("sync_enable", withWindowLabel());

/** Links the open wiki to an existing remote wiki shared with the user. */
export const syncJoin = (remoteWikiId: string) => tauriInvoke<void>("sync_join", withWindowLabel({ remoteWikiId }));

/** Web only: after Save to account, keeps the browser's records under the account wiki `wikiId`. */
export const webMoveToAccount = (wikiId: string) => tauriInvoke<void>("web_move_to_account", { wikiId });

/** Web only: removes the open wiki's records from this browser. */
export const webDeleteWiki = () => tauriInvoke<void>("web_delete_wiki", {});

/** Runs one push/pull round for the open wiki. */
export const syncNow = () => tauriInvoke<SyncReport>("sync_now", withWindowLabel());

export const setUiZoom = (percent: number) => tauriInvoke<void>("set_ui_zoom", { percent });

/** macOS title bar (src/title-bar.ts): the header moves the window. */
export const windowStartDragging = () => tauriInvoke<void>("plugin:window|start_dragging");
export const windowIsFullscreen = () => tauriInvoke<boolean>("plugin:window|is_fullscreen");
/** The app's zoom on this computer in percent, or null where the app has no zoom of its own. */
export const uiZoom = () => tauriInvoke<number | null>("ui_zoom");
/** Zooms or minimises the window, as set in macOS System Settings. */
export const titleBarDoubleClick = () => tauriInvoke<void>("title_bar_double_click");
