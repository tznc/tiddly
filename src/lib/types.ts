/** --- TiddlyWiki sync / host bridge IPC -------------------------------- */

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
  /** The note as saved, when its file differs from what was sent. */
  fields?: Record<string, string>;
  modified: string;
  /** The copy that kept what was sent, when the note's file had changed on disk. */
  conflict?: { file: string; text: string };
}

export interface ImportedTiddlerFileError {
  path: string;
  message: string;
}

export interface ImportTiddlerFilesResult {
  /** Titles of the tiddlers that were saved. */
  imported: string[];
  errors: ImportedTiddlerFileError[];
  /** What a file held that was not imported, as sentences for the user. */
  notices?: string[];
  /** Flashcards that an Anki package made. */
  cards?: number;
  /** Anki notes that `cards` or a notice about edited notes speaks for. */
  counted?: string[];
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

export interface GraphNode {
  id: string;
  title: string;
  nodeType: string;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  relation: "wikilink" | "tag" | "card";
}

export interface GraphNetworkResponse {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    nodeCount: number;
    edgeCount: number;
  };
}

export interface GraphNodeDetailResponse {
  title: string;
  tags: string[];
  outgoing: string[];
  backlinks: Array<{ title: string; snippet: string }>;
}

export interface GraphIndexStatus {
  ready: boolean;
  nodeCount: number;
  edgeCount: number;
  lastIndexedAt: string;
  mode: string;
  version: number;
}

export interface HistoryVersionSummary {
  id: number;
  changeType: "save" | "delete" | "outside";
  snapshotAt: string;
  revision: string | null;
  /** The member whose signed change this was; `null` when made on this device. */
  author: string | null;
}

/** One version in the wiki-wide activity feed (`history_recent_activity`). */
export interface HistoryActivityEntry {
  id: number;
  title: string;
  changeType: "save" | "delete" | "outside";
  snapshotAt: string;
  /** The member whose signed change this was; `null` when made on this device. */
  author: string | null;
}

export interface WorkflowRunRecord {
  id: number;
  workflowTitle: string;
  startedAt: string;
  finishedAt: string;
  status: "success" | "error";
  message: string;
  actionsRun: number;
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
  /** Rendered drawings: Excalidraw scene text → SVG markup, written in place of the scene JSON. */
  drawingSvgs?: Record<string, string>;
}

/** AnkiConnect, for decks that stay in the user's Anki collection. */
export interface AnkiStatus {
  connected: boolean;
  profile: string | null;
  error: string | null;
}

export interface AnkiDeck {
  id: string;
  name: string;
  new: number;
  learning: number;
  review: number;
}

export type AnkiRating = "again" | "hard" | "good" | "easy";

/** One bibliography source of the open wiki (`cite_sources`). */
export interface CiteSourceStatus {
  path: string;
  entries: number;
  /** Entries that could not be read or have no citation key. */
  skipped: number;
  error: string | null;
}

/** A CSL-JSON item; `id` is the citation key. */
export type CslItem = { id: string; [field: string]: unknown };

/** A citation style that ships with the app (`cite_styles`). */
export interface CiteStyle {
  id: string;
  title: string;
}

/** One cited source inside a citation group, e.g. `@key, p. 12`. */
export interface CiteItem {
  key: string;
  prefix?: string;
  suffix?: string;
  suppressAuthor?: boolean;
  authorInText?: boolean;
}

/** `cite_render` output: HTML per citation group, bibliography entries, unknown keys. */
export interface CiteRendered {
  citations: string[];
  bibliography: { key: string; html: string }[];
  missing: string[];
  /** Set when Zotero could not be asked and saved copies were used instead. */
  warning: string | null;
}

/** `cite_references`: CSL items for citation keys, and a warning when Zotero could not be asked. */
export interface CiteReferences {
  items: CslItem[];
  warning: string | null;
}

/** `zotero_status`: what Zotero on this computer offers right now. */
export interface ZoteroStatus {
  localApi: boolean;
  betterBibtex: boolean;
  error: string | null;
}

export interface AnkiCard {
  id: string;
  questionHtml: string;
  answerHtml: string;
  css: string;
  stateToken: string;
  answers: { rating: AnkiRating; label: string }[];
}

/** A plugin tiddler installed in the wiki folder (`list_plugins`). */
export interface InstalledPlugin {
  title: string;
  name: string | null;
  description: string | null;
  version: string | null;
  pluginType: string;
}

export interface MarkdownStorageState {
  enabled: boolean;
  /** False for Obsidian vaults and Logseq graphs, which always store notes as Markdown. */
  supported: boolean;
}

/** A heading of an `.org` file (`org_items`); `path` is the enclosing headings then its own, dates use the field form. */
export interface OrgItem {
  file: string;
  path: string[];
  start: number;
  end: number;
  level: number;
  todo: string | null;
  done: boolean;
  priority: string | null;
  scheduled: string | null;
  deadline: string | null;
  closed: string | null;
  tags: string[];
  id: string | null;
}

/** Changes to one heading (`org_item_update`): omit to keep, `""` removes; `now` is local `YYYY-MM-DDTHH:MM`. */
export interface OrgItemUpdate {
  file: string;
  start: number;
  heading: string;
  todo?: string;
  priority?: string;
  scheduled?: string;
  deadline?: string;
  now: string;
}

export interface PluginList {
  installed: InstalledPlugin[];
  /** Titles of every plugin marked disabled, first-party ones included. */
  disabled: string[];
}

/** What the wiki boots with (`plugin_boot_state`). */
export interface PluginBootState {
  /** Approved, enabled plugin packs (all fields), preloaded before TiddlyWiki boots. */
  approved: Record<string, string>[];
  /** Packs in the wiki folder with no valid approval for their current content. */
  pending: string[];
  /** Titles to boot disabled: user-disabled plugins plus every pending pack. */
  disabled: string[];
}

/** A pack to review (`plugin_review`): what to show, and the hash that approves exactly that. */
export interface PluginReview {
  fields: Record<string, string>;
  hash: string;
}

/** A plugin in the Tiddly plugin registry (`registry_search`). */
/** One pack in the pinned plugin catalog (web/static/plugins/catalog.json). */
export interface CatalogEntry {
  id: string;
  title: string;
  name: string;
  description: string;
  version: string;
  kind: "plugin" | "theme";
  source: string;
  url: string;
  sha256: string;
}

export interface RegistryListing {
  slug: string;
  name: string;
  description: string;
  latestVersion: string;
  hasJavascript: boolean;
  updatedAt: string;
}
