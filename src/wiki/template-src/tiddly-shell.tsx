// TW5 React-driven widgets: <$tiddly-header/> and <$tiddly-sidebar/>
//
// module-type: widget — TW executes this in a CJS sandbox with `require` and `exports` in scope.
// React is bundled inline by esbuild; the TW Widget base class is resolved at runtime.

import { useEffect, useRef, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ChevronDown, Menu } from "lucide-react";

import { runPreview } from "./plugin-preview";
import { Anchor } from "../plugins/components/anchor";
import { installMarkdownConvert } from "./markdown-convert";
import { installPluginTools } from "./plugin-tools";
import { HOME_TITLE, HOME_VIEW_TITLE } from "./shell-home";
import {
  applyThemeMode,
  applyThemeModeClass,
  readDarkModePreference,
  storedThemeExplicit,
  subscribeSystemDarkMode,
  THEME_MODE_STORAGE_KEY,
} from "../theme-mode";
import { siteTitleBrandMark } from "../site-title-mark";
import { COLOR_SCHEME_TITLE } from "../../themes/contract";
import {
  ARCHIVE_LABEL,
  INBOX_LABEL,
  INBOX_VIEW_TITLE,
  JOURNAL_MODE_STATE_TITLE,
  JOURNAL_VIEW_TITLE,
  parseStore,
  TRASH_STORE_TITLE,
  TRASH_VIEW_TITLE,
} from "../plugins/tiddly-trash/trash-core";
import { ALL_VIEW_TITLE } from "../plugins/tiddly-all/all-core";
import { CALENDAR_VIEW_TITLE } from "../plugins/tiddly-calendar/calendar-core";
import { ZETTELKASTEN_VIEW_TITLE } from "../plugins/tiddly-zettelkasten/zettel-core";
import { GRAPH_VIEW_TITLE } from "../plugins/tiddly-graph/shared";
import {
  countActiveReminders,
  parseStore as parseReminderStore,
  REMINDERS_STORE_TITLE,
  REMINDERS_VIEW_TITLE,
} from "../plugins/tiddly-reminders/reminders-core";
import { loadDeadlineWarnings } from "../plugins/tiddly-org/agenda-wiki";
import { SRS_REVIEW_VIEW_TITLE } from "../plugins/tiddly-srs/srs-core";
import { loadDueCards } from "../plugins/tiddly-srs/wiki-cards";
import { CANVAS_OPEN_STATE_TITLE, CANVAS_PANE_TITLE } from "../plugins/tiddly-canvas/canvas-core";
import { openCanvasPane } from "../plugins/tiddly-canvas/canvas-wiki";
import { TREE_VIEW_TITLE } from "../plugins/tiddly-tree/tree-core";
import { WORKFLOWS_VIEW_TITLE } from "../plugins/tiddly-workflows/shared";
import { GraphInspector } from "../plugins/tiddly-graph/graph";
import { AiActionsMenu } from "../plugins/tiddly-ai/actions-menu";
import { AgentDock, PLUGIN_INSTRUCTIONS, WIKI_SYSTEM_PROMPT } from "../plugins/tiddly-ai/agent-dock";
import { AgentBoard, BOARD_VIEW_TITLE } from "../plugins/tiddly-ai/board";
import { createAgentStore, type AgentChat, type AgentStore } from "../plugins/tiddly-ai/agent-store";
import { OPTIONS_INSTRUCTIONS } from "../plugins/tiddly-ai/options";
import { LEASE_MS, boardPrompt, createCoordinator, readTasks, subagentPrompt } from "../plugins/tiddly-ai/coordinator";
import {
  MEMORY_INSTRUCTIONS,
  ORCHESTRATOR_HISTORY_TITLE,
  ORCHESTRATOR_PROVIDER_TITLE,
  orchestratorChat,
  orchestratorPrompt,
  readOrchestratorProvider,
  saveOrchestrator,
} from "../plugins/tiddly-ai/orchestrator";
import { installTiddlyAi, type AiProvider, type TiddlyAiApi } from "../plugins/tiddly-ai/client";
import { listJournalTitles } from "../plugins/tiddly-inbox/journal-list";
import { listInboxTitles } from "../plugins/tiddly-inbox/inbox-core";
import { JournalManagerWidget } from "../plugins/tiddly-inbox/journal-manager-widget";
import { buildTagTree, parseTwList, type TagTreeNode } from "../plugins/shared-tags";
import { Badge } from "../plugins/components/ui/badge";
import { Button } from "../plugins/components/ui/button";
import { Card, CardContent, CardHeader } from "../plugins/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "../plugins/components/ui/popover";
import { Tabs, TabsTrigger } from "../plugins/components/ui/tabs";
import { useIsMobile } from "../plugins/hooks/use-mobile";
import { cn } from "../plugins/lib/utils";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../components/sheet";
import {
  Sidebar as ShadcnSidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  useSidebar,
} from "../../components/sidebar";
import { formatInspectorTimestamp } from "./inspector-timestamp";
import type { TwRequire } from "../plugins/lib/tw-widget";
import { collectDrawingSvgs, loadSceneRenderer } from "../plugins/tiddly-excalidraw/export-svgs";

const NAVIGATE_OPEN_SOLO_MESSAGE = "tiddly:navigate-open-solo";
const NAVIGATE_OPEN_SOLO_EVENT = "tiddly-shell:navigate-open-solo";
/** Opens or closes the phone sidebar drawer. The header and the sidebar are separate React roots. */
const SIDEBAR_DRAWER_EVENT = "tiddly-shell:sidebar-drawer";
/** Holds the tiddler whose details sheet is open on a phone. `$:/temp/` tiddlers are never saved. */
const DETAILS_TITLE = "$:/temp/tiddly-shell/details";

declare const $tw: {
  browser: boolean;
  tiddlyAi?: TiddlyAiApi;
  Tiddler: new (...parts: unknown[]) => { fields: Record<string, unknown> };
  utils: {
    formatDateString(date: Date, template: string): string;
  };
  syncer?: {
    tiddlerInfo?: Record<string, unknown>;
    syncFromServer?(): void;
  };
  wiki: {
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    filterTiddlers(filter: string): string[];
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    removeEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    getTiddlerList(title: string, field?: string): string[];
    getTiddlerBacklinks(targetTitle: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlersWithTag(tag: string): string[];
    getTiddlerText(title: string, defaultText?: string): string;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
  };
};
declare const window: Window &
  typeof globalThis & {
    __TW_TAURI_BRIDGE__?: {
      tw_get_skinny_tiddlers?: () => Promise<Array<{ title?: string; fields?: Record<string, unknown> }>>;
    };
  };

declare const require: TwRequire;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

const VIEW_CRUMB_LABELS: Record<string, string> = {
  [HOME_VIEW_TITLE]: HOME_TITLE,
  [ALL_VIEW_TITLE]: "All",
  [ZETTELKASTEN_VIEW_TITLE]: "Zettelkasten",
  [INBOX_VIEW_TITLE]: "Inbox",
  [TRASH_VIEW_TITLE]: "Trash",
  [GRAPH_VIEW_TITLE]: "Graph",
  [CALENDAR_VIEW_TITLE]: "Calendar",
  [TREE_VIEW_TITLE]: "Trees",
  [WORKFLOWS_VIEW_TITLE]: "Workflows",
  [BOARD_VIEW_TITLE]: "Board",
  [JOURNAL_VIEW_TITLE]: "Journal",
  [ARCHIVE_LABEL]: "Archive",
};

/** First-party views (`$:/plugins/tiddly-*`) show their `caption`, never the raw system title. */
function crumbLabel(title: string): string {
  const caption = title.startsWith("$:/plugins/tiddly-") ? $tw.wiki.getTiddler(title)?.fields?.caption : undefined;
  return VIEW_CRUMB_LABELS[title] ?? (typeof caption === "string" && caption ? caption : title);
}

function trashedTitleSet(wiki: typeof $tw.wiki): Set<string> {
  const raw = wiki.getTiddlerText(TRASH_STORE_TITLE, "");
  const store = parseStore(raw);
  return new Set(Object.keys(store.items));
}

declare const exports: Record<string, unknown>;

// ─── Header ────────────────────────────────────────────────────────────────

interface HeaderProps {
  siteTitle: string;
  currentTiddler: string;
  navigate: (title: string) => void;
  navigateOpenSolo: (title: string) => void;
  openCmdk: () => void;
  switchToMainWiki: () => Promise<void>;
  switchToSubwiki: (id: string) => Promise<void>;
  configureActiveSubwiki: () => Promise<void>;
  deleteActiveSubwiki: () => Promise<void>;
  exportWikis: (options: {
    subwikiIds: string[];
    mode: "static" | "singleHtml";
    theme: "tiddly-theme" | "vanilla";
  }) => Promise<void>;
}

function slugifySubwikiName(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "subwiki";
}

function joinPath(base: string, segment: string): string {
  if (!base) return segment;
  const normalizedBase = base.replace(/[\\/]+$/, "");
  const separator = normalizedBase.includes("\\") ? "\\" : "/";
  const normalizedSegment = segment.replace(/^[\\/]+/, "");
  return `${normalizedBase}${separator}${normalizedSegment}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function reloadPage(): void {
  try {
    window.location.reload();
  } catch {
    // Ignore environments (like JSDOM) where navigation APIs are incomplete.
  }
}

type HeaderSubwikiRecord = {
  id: string;
  name: string;
  path: string;
  createdAt: string;
  lastOpenedAt: string;
};

interface RiverHeaderProps {
  openCount: number;
  workspaceCount: number;
  createNewNote: () => void;
  onFilterChange: (mode: RiverFilterMode) => void;
  onSortChange: (mode: RiverSortMode) => void;
  filterEnabled: boolean;
  sortEnabled: boolean;
  filterMode: RiverFilterMode;
  sortMode: RiverSortMode;
  statusValues: string[];
  authorValues: string[];
}

type RiverFilterMode = { type: "all" } | { type: "status"; value: string } | { type: "author"; value: string };
type RiverSortMode = { field: "updated"; direction: "desc" | "asc" } | { field: "created"; direction: "desc" | "asc" };

function Header({
  siteTitle,
  currentTiddler,
  navigate: _navigate,
  navigateOpenSolo,
  openCmdk,
  switchToMainWiki,
  switchToSubwiki,
  configureActiveSubwiki,
  deleteActiveSubwiki,
  exportWikis,
}: HeaderProps): ReactElement {
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => readDarkModePreference());
  const [subwikis, setSubwikis] = useState<HeaderSubwikiRecord[]>([]);
  const [activeSubwikiId, setActiveSubwikiId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  /** Web only: where this wiki is kept, and the action that saves it. The parent shell sends it (SaveToAccount). */
  const [saveState, setSaveState] = useState<{ status: string; action: string } | null>(null);
  /** Web only: the wikis kept in this browser, from the parent shell (BrowserWikisHost). */
  const [browserWikis, setBrowserWikis] = useState<{ activeId: string; wikis: { id: string; name: string }[] } | null>(
    null,
  );
  const [exportOpen, setExportOpen] = useState(false);
  const [exportMode, setExportMode] = useState<"static" | "singleHtml">("singleHtml");
  const [exportTheme, setExportTheme] = useState<"tiddly-theme" | "vanilla">("tiddly-theme");
  const [mainRootPath, setMainRootPath] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createPath, setCreatePath] = useState("");
  const [createPathDirty, setCreatePathDirty] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [configureOpen, setConfigureOpen] = useState(false);
  const [configureId, setConfigureId] = useState<string | null>(null);
  const [configureName, setConfigureName] = useState("");
  const [configurePath, setConfigurePath] = useState("");
  const [configureBusy, setConfigureBusy] = useState(false);
  const [configureError, setConfigureError] = useState<string | null>(null);
  const [selectedSubwikiIds, setSelectedSubwikiIds] = useState<Set<string>>(new Set());
  const [exportBusy, setExportBusy] = useState(false);
  const [toast, setToast] = useState<{ message: string; outputDir: string } | null>(null);
  const menuRootRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useIsMobile();

  useEffect(() => {
    let cancelled = false;
    const bridge = (
      window as Window & {
        __TW_TAURI_BRIDGE__?: {
          subwiki_list?: () => Promise<{
            mainRootPath: string;
            activeSubwikiId?: string | null;
            subwikis: HeaderSubwikiRecord[];
          }>;
        };
      }
    ).__TW_TAURI_BRIDGE__;
    if (!bridge?.subwiki_list) return;
    bridge
      .subwiki_list()
      .then((data: { mainRootPath?: string; subwikis: HeaderSubwikiRecord[]; activeSubwikiId?: string | null }) => {
        if (cancelled) return;
        setMainRootPath(data.mainRootPath ?? "");
        setSubwikis(data.subwikis ?? []);
        setActiveSubwikiId(data.activeSubwikiId ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        setMainRootPath("");
        setSubwikis([]);
        setActiveSubwikiId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [siteTitle]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "tiddly:open-export-modal") {
        setSelectedSubwikiIds(new Set(subwikis.map((entry) => entry.id)));
        setExportMode("singleHtml");
        setExportTheme("tiddly-theme");
        setExportOpen(true);
        return;
      }
      if (event.data?.type === "tiddly:export-complete-toast") {
        setToast({
          message: String(event.data?.message ?? "Export complete"),
          outputDir: String(event.data?.outputDir ?? ""),
        });
        return;
      }
      if (event.data?.type === NAVIGATE_OPEN_SOLO_MESSAGE) {
        const title = typeof event.data?.title === "string" ? event.data.title : "";
        if (!title) return;
        window.dispatchEvent(new CustomEvent(NAVIGATE_OPEN_SOLO_EVENT, { detail: { title } }));
        return;
      }
      if (event.data?.type === "tiddly:tiddlers-imported" || event.data?.type === "tiddly:window-focused") {
        // Nudge the syncer to pick up drag-and-drop imported tiddlers, or files
        // changed while the window was in the background, immediately instead
        // of waiting for its next poll interval.
        $tw.syncer?.syncFromServer?.();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [subwikis]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "tiddly:save-state") setSaveState(event.data.state ?? null);
      if (event.data?.type === "tiddly:wiki-list") setBrowserWikis(event.data);
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: "tiddly:request-save-state" }, "*");
    window.parent.postMessage({ type: "tiddly:request-wikis" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    if (siteTitle) window.parent.postMessage({ type: "tiddly:wiki-title", title: siteTitle }, "*");
  }, [siteTitle]);

  useEffect(() => {
    const onOpenConfigure = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: unknown; name?: unknown; path?: unknown }>).detail;
      const id = typeof detail?.id === "string" ? detail.id : "";
      if (!id) return;
      setConfigureId(id);
      setConfigureName(typeof detail?.name === "string" ? detail.name : "");
      setConfigurePath(typeof detail?.path === "string" ? detail.path : "");
      setConfigureError(null);
      setConfigureOpen(true);
    };
    window.addEventListener("tiddly:open-configure-subwiki-modal", onOpenConfigure as EventListener);
    return () => window.removeEventListener("tiddly:open-configure-subwiki-modal", onOpenConfigure as EventListener);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (!menuRootRef.current?.contains(target)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [menuOpen]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!createOpen || createPathDirty || !mainRootPath) return;
    setCreatePath(joinPath(mainRootPath, slugifySubwikiName(createName)));
  }, [createName, createOpen, createPathDirty, mainRootPath]);

  const activeSubwiki = subwikis.find((entry) => entry.id === activeSubwikiId);
  const heading = activeSubwiki ? activeSubwiki?.name : siteTitle;
  const brandMark = siteTitleBrandMark(siteTitle);
  // theme-startup writes the active theme's color schemes; a single scheme hides the toggle.
  const colorScheme = $tw.wiki.getTiddlerText(COLOR_SCHEME_TITLE, "both");
  const canToggleColorScheme = colorScheme === "both";
  const effectiveDarkMode = canToggleColorScheme ? isDarkMode : colorScheme === "dark";
  const nextIsDarkMode = !isDarkMode;
  const wikis = browserWikis?.wikis ?? [];
  const openIndex = wikis.findIndex((w) => w.id === browserWikis?.activeId);
  const browserWikiItem = (w: { id: string; name: string }) => (
    <button
      key={w.id}
      className="river-menu-item"
      type="button"
      onClick={() => {
        setMenuOpen(false);
        window.parent.postMessage({ type: "tiddly:open-wiki", id: w.id }, "*");
      }}
    >
      <span className="truncate">{w.name}</span>
    </button>
  );

  useEffect(() => {
    applyThemeMode(effectiveDarkMode);
  }, [effectiveDarkMode]);

  useEffect(() => {
    if (!$tw.browser) return;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(THEME_MODE_STORAGE_KEY);
    } catch {
      raw = null;
    }
    if (storedThemeExplicit(raw) !== null) return;
    return subscribeSystemDarkMode(setIsDarkMode);
  }, []);

  return (
    <header className="tb [-webkit-app-region:drag]">
      {isMobile && (
        <Button
          variant="ghost"
          className="-ml-2 size-10 shrink-0 p-0 [-webkit-app-region:no-drag]"
          type="button"
          aria-label="Open sidebar"
          onClick={() => setSidebarDrawerOpen(true)}
        >
          <Menu aria-hidden className="size-5" />
        </Button>
      )}
      <div className="tb-brand [-webkit-app-region:no-drag]" ref={menuRootRef}>
        <div className="tb-mark">{brandMark}</div>
        <div className="river-menu-wrap">
          <button
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="tb-title"
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="truncate">{heading || "TiddlyWiki"}</span>
            <ChevronDown
              aria-hidden
              className={cn(
                "tb-title-chevron ml-auto size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none",
                menuOpen && "rotate-180",
              )}
            />
          </button>
          {menuOpen && (
            <div className="river-menu river-menu--left" role="menu" aria-label="Wiki selector">
              {wikis.slice(0, Math.max(openIndex, 0)).map(browserWikiItem)}
              <button
                className={cn("river-menu-item", !activeSubwikiId && "is-active")}
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void switchToMainWiki().then(() => reloadPage());
                }}
              >
                <span className="truncate">{siteTitle || "Main wiki"}</span>
              </button>
              {subwikis.map((entry) => (
                <button
                  key={entry.id}
                  className={cn(
                    "river-menu-item",
                    "river-menu-item-subwiki",
                    activeSubwikiId === entry.id && "is-active",
                  )}
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void switchToSubwiki(entry.id).then(() => reloadPage());
                  }}
                >
                  {entry?.name}
                </button>
              ))}
              {wikis.slice(openIndex + 1).map(browserWikiItem)}
              {(mainRootPath || browserWikis) && <div className="river-menu-separator" role="separator" />}
              {browserWikis && (
                <button
                  className="river-menu-item"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    window.parent.postMessage({ type: "tiddly:new-wiki" }, "*");
                  }}
                >
                  New wiki…
                </button>
              )}
              {openIndex >= 0 && (
                <button
                  className="river-menu-item"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    window.parent.postMessage({ type: "tiddly:delete-wiki" }, "*");
                  }}
                >
                  Delete wiki…
                </button>
              )}
              {mainRootPath && (
                <button
                  className="river-menu-item"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setCreateName("");
                    setCreatePathDirty(false);
                    setCreatePath(joinPath(mainRootPath, "subwiki"));
                    setCreateError(null);
                    setCreateOpen(true);
                  }}
                >
                  New sub-wiki…
                </button>
              )}
              {activeSubwikiId && (
                <button
                  className="river-menu-item"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void configureActiveSubwiki();
                  }}
                >
                  Configure subwiki…
                </button>
              )}
              {activeSubwikiId && (
                <button
                  className="river-menu-item"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void deleteActiveSubwiki();
                  }}
                >
                  Delete subwiki…
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <nav className="tb-crumb [-webkit-app-region:no-drag]" aria-label="Breadcrumb">
        {currentTiddler && (
          <>
            <strong className="cursor-default truncate whitespace-nowrap">{crumbLabel(currentTiddler)}</strong>
          </>
        )}
      </nav>
      <div className="tb-spacer" />
      <Anchor name="header-actions" className="tb-anchor [-webkit-app-region:no-drag]" />
      <div
        className="tb-seg [-webkit-app-region:no-drag]"
        role="group"
        aria-label="Header controls"
        data-tiddly-part="header:controls"
      >
        {hasView(GRAPH_VIEW_TITLE) && (
          <button
            className="tb-icon"
            type="button"
            aria-label="Graph view"
            title="Graph"
            onClick={() => navigateOpenSolo(GRAPH_VIEW_TITLE)}
          >
            <DocIcon />
            <span>Graph</span>
          </button>
        )}
        {canToggleColorScheme && (
          <Button
            variant="ghost"
            className="tb-icon tb-icon-only"
            type="button"
            aria-label={nextIsDarkMode ? "Switch to dark" : "Switch to light"}
            title={nextIsDarkMode ? "Switch to dark" : "Switch to light"}
            onClick={() => {
              localStorage.setItem(THEME_MODE_STORAGE_KEY, String(!nextIsDarkMode));
              applyThemeModeClass(nextIsDarkMode);
              setIsDarkMode(nextIsDarkMode);
            }}
          >
            <span aria-hidden="true">{nextIsDarkMode ? "☾" : "☀"}</span>
          </Button>
        )}
      </div>
      <button
        className="tb-search [-webkit-app-region:no-drag]"
        onClick={openCmdk}
        type="button"
        aria-label="Open command menu"
        data-tiddly-part="header:search"
      >
        <span className="tb-search-ico" aria-hidden="true">
          ⌕
        </span>
        <span>Search, jump, or run a command…</span>
        <span className="kbd">⌘K</span>
      </button>
      {saveState && (
        <div className="tb-save [-webkit-app-region:no-drag]">
          <span>{saveState.status}</span>
          <Button
            className="tb-save-action"
            type="button"
            onClick={() => window.parent.postMessage({ type: "tiddly:open-sync" }, "*")}
          >
            {saveState.action}
          </Button>
        </div>
      )}
      {createOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.28)",
            zIndex: 9999,
            display: "grid",
            placeItems: "center",
          }}
        >
          <div
            style={{
              width: "min(640px, 94vw)",
              background: "var(--card)",
              borderRadius: "14px",
              border: "1px solid var(--border)",
              boxShadow: "var(--shadow-lg)",
              padding: "16px",
            }}
          >
            <h3 style={{ margin: "0 0 10px 0" }}>New sub-wiki</h3>
            <div style={{ display: "grid", gap: "10px" }}>
              <label style={{ display: "grid", gap: "6px" }}>
                <span style={{ fontWeight: 600 }}>Name</span>
                <input
                  type="text"
                  value={createName}
                  disabled={createBusy}
                  onChange={(event) => {
                    setCreateName(event.currentTarget.value);
                    setCreateError(null);
                  }}
                  placeholder="Subwiki name"
                />
              </label>
              <label style={{ display: "grid", gap: "6px" }}>
                <span style={{ fontWeight: 600 }}>Directory path</span>
                <input type="text" readOnly value={createPath} disabled style={{ color: "var(--muted-foreground)" }} />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="tc-btn-invisible"
                  disabled={createBusy}
                  onClick={() => {
                    const bridge = (
                      window as typeof window & {
                        __TW_TAURI_BRIDGE__?: { pick_folder?: () => Promise<string | null> };
                      }
                    ).__TW_TAURI_BRIDGE__;
                    if (!bridge?.pick_folder) return;
                    void bridge.pick_folder().then((path) => {
                      if (!path) return;
                      setCreatePath(path);
                      setCreatePathDirty(true);
                      setCreateError(null);
                    });
                  }}
                >
                  Choose folder…
                </button>
              </div>
              {createError && <div style={{ color: "var(--destructive)", fontSize: "13px" }}>{createError}</div>}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "14px" }}>
              <button
                type="button"
                className="tc-btn-invisible"
                disabled={createBusy}
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="tc-btn-invisible"
                disabled={createBusy || !createName.trim() || !createPath.trim()}
                onClick={() => {
                  const bridge = (
                    window as typeof window & {
                      __TW_TAURI_BRIDGE__?: { subwiki_add?: (name: string, path: string) => Promise<unknown> };
                    }
                  ).__TW_TAURI_BRIDGE__;
                  if (!bridge?.subwiki_add) return;
                  setCreateBusy(true);
                  setCreateError(null);
                  void bridge
                    .subwiki_add(createName.trim(), createPath.trim())
                    .then(() => {
                      setCreateOpen(false);
                      reloadPage();
                    })
                    .catch((error) => {
                      setCreateError(errorMessage(error));
                    })
                    .finally(() => setCreateBusy(false));
                }}
              >
                {createBusy ? "Creating..." : "Create"}
              </button>
            </div>
          </div>
        </div>
      )}
      {configureOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.28)",
            zIndex: 9999,
            display: "grid",
            placeItems: "center",
          }}
        >
          <div
            style={{
              width: "min(640px, 94vw)",
              background: "var(--card)",
              borderRadius: "14px",
              border: "1px solid var(--border)",
              boxShadow: "var(--shadow-lg)",
              padding: "16px",
            }}
          >
            <h3 style={{ margin: "0 0 10px 0" }}>Configure SubWiki</h3>
            <div style={{ display: "grid", gap: "10px" }}>
              <label style={{ display: "grid", gap: "6px" }}>
                <span style={{ fontWeight: 600 }}>Name</span>
                <input
                  aria-label="Name"
                  type="text"
                  value={configureName}
                  disabled={configureBusy}
                  onChange={(event) => {
                    setConfigureName(event.currentTarget.value);
                    setConfigureError(null);
                  }}
                />
              </label>
              <label style={{ display: "grid", gap: "6px" }}>
                <span style={{ fontWeight: 600 }}>Directory path</span>
                <input
                  aria-label="Directory path"
                  type="text"
                  value={configurePath}
                  disabled={configureBusy}
                  onChange={(event) => {
                    setConfigurePath(event.currentTarget.value);
                    setConfigureError(null);
                  }}
                />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="tc-btn-invisible"
                  disabled={configureBusy}
                  onClick={() => {
                    const bridge = (
                      window as typeof window & {
                        __TW_TAURI_BRIDGE__?: { pick_folder?: () => Promise<string | null> };
                      }
                    ).__TW_TAURI_BRIDGE__;
                    if (!bridge?.pick_folder) return;
                    void bridge.pick_folder().then((path) => {
                      if (!path) return;
                      setConfigurePath(path);
                      setConfigureError(null);
                    });
                  }}
                >
                  Choose folder…
                </button>
              </div>
              {configureError && <div style={{ color: "var(--destructive)", fontSize: "13px" }}>{configureError}</div>}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "14px" }}>
              <button
                type="button"
                className="tc-btn-invisible"
                disabled={configureBusy}
                onClick={() => setConfigureOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="tc-btn-invisible"
                disabled={configureBusy || !configureName.trim() || !configurePath.trim()}
                onClick={() => {
                  if (!configureId) return;
                  const bridge = (
                    window as typeof window & {
                      __TW_TAURI_BRIDGE__?: {
                        subwiki_configure?: (id: string, name: string, path: string) => Promise<unknown>;
                      };
                    }
                  ).__TW_TAURI_BRIDGE__;
                  if (!bridge?.subwiki_configure) return;
                  setConfigureBusy(true);
                  setConfigureError(null);
                  void bridge
                    .subwiki_configure(configureId, configureName.trim(), configurePath.trim())
                    .then(() => {
                      setConfigureOpen(false);
                      reloadPage();
                    })
                    .catch((error) => setConfigureError(errorMessage(error)))
                    .finally(() => setConfigureBusy(false));
                }}
              >
                {configureBusy ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
      {exportOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.28)",
            zIndex: 9999,
            display: "grid",
            placeItems: "center",
          }}
        >
          <div
            style={{
              width: "min(700px, 94vw)",
              maxHeight: "84vh",
              overflow: "auto",
              background: "var(--card)",
              borderRadius: "14px",
              border: "1px solid var(--border)",
              boxShadow: "var(--shadow-lg)",
              padding: "16px",
            }}
          >
            <h3 style={{ margin: "0 0 10px 0" }}>Export Wiki</h3>
            <p style={{ margin: "0 0 14px 0", color: "var(--muted-foreground)" }}>
              Choose export mode, theme, and subwikis to include. Destination folder will be selected next.
            </p>
            <div style={{ marginBottom: "12px" }}>
              <div style={{ fontWeight: 600, marginBottom: "8px" }}>Mode</div>
              <label style={{ display: "block" }}>
                <input
                  type="radio"
                  checked={exportMode === "singleHtml"}
                  onChange={() => setExportMode("singleHtml")}
                />{" "}
                Interactive single HTML
              </label>
              <label style={{ display: "block" }}>
                <input type="radio" checked={exportMode === "static"} onChange={() => setExportMode("static")} /> Static
                site output
              </label>
            </div>
            <div style={{ marginBottom: "12px" }}>
              <div style={{ fontWeight: 600, marginBottom: "8px" }}>Theme</div>
              <label style={{ display: "block" }}>
                <input
                  type="radio"
                  checked={exportTheme === "tiddly-theme"}
                  onChange={() => setExportTheme("tiddly-theme")}
                />{" "}
                tiddly-theme
              </label>
              <label style={{ display: "block" }}>
                <input type="radio" checked={exportTheme === "vanilla"} onChange={() => setExportTheme("vanilla")} />{" "}
                vanilla
              </label>
            </div>
            <div style={{ marginBottom: "14px" }}>
              <div style={{ fontWeight: 600, marginBottom: "8px" }}>Include subwikis</div>
              {subwikis.length === 0 ? (
                <div style={{ color: "var(--muted-foreground)" }}>No subwikis configured.</div>
              ) : (
                subwikis.map((entry) => {
                  const checked = selectedSubwikiIds.has(entry.id);
                  return (
                    <label key={entry.id} style={{ display: "block" }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          setSelectedSubwikiIds((prev) => {
                            const next = new Set(prev);
                            if (event.currentTarget.checked) next.add(entry.id);
                            else next.delete(entry.id);
                            return next;
                          });
                        }}
                      />{" "}
                      {entry?.name}
                    </label>
                  );
                })
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button
                type="button"
                className="tc-btn-invisible"
                disabled={exportBusy}
                onClick={() => setExportOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="tc-btn-invisible"
                disabled={exportBusy}
                onClick={() => {
                  setExportBusy(true);
                  void exportWikis({
                    subwikiIds: [...selectedSubwikiIds],
                    mode: exportMode,
                    theme: exportTheme,
                  })
                    .then(() => setExportOpen(false))
                    .finally(() => setExportBusy(false));
                }}
              >
                {exportBusy ? "Exporting..." : "Choose folder and export"}
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && (
        <div
          className="fixed right-4 bottom-4 z-[10000] w-[min(420px,92vw)] rounded-xl border border-border bg-popover p-3 shadow-lg"
          role="status"
          aria-live="polite"
        >
          <div className="text-sm font-semibold text-foreground">{toast.message}</div>
          <div className="mt-1 break-all text-xs text-muted-foreground">{toast.outputDir}</div>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              className="rounded-md border border-border bg-muted px-2.5 py-1 text-xs text-foreground"
              onClick={() => {
                const bridge = (
                  window as typeof window & {
                    __TW_TAURI_BRIDGE__?: { open_directory?: (path: string) => Promise<void> };
                  }
                ).__TW_TAURI_BRIDGE__;
                if (!bridge?.open_directory) return;
                void bridge.open_directory(toast.outputDir);
              }}
            >
              {/Mac|iPhone|iPad/.test(navigator.userAgent) ? "Open in Finder" : "Open Folder"}
            </button>
            <button
              type="button"
              className="rounded-md border border-border bg-transparent px-2.5 py-1 text-xs text-muted-foreground"
              onClick={() => setToast(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

function RiverHeader({
  openCount,
  workspaceCount,
  createNewNote,
  onFilterChange,
  onSortChange,
  filterEnabled,
  sortEnabled,
  filterMode,
  sortMode,
  statusValues,
  authorValues,
}: RiverHeaderProps): ReactElement {
  const [openMenu, setOpenMenu] = useState<null | "filter" | "sort">(null);
  const [openSubmenu, setOpenSubmenu] = useState<null | "status" | "author">(null);
  const menuRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRootRef.current?.contains(target)) return;
      setOpenMenu(null);
      setOpenSubmenu(null);
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [openMenu]);

  const filterLabel = filterMode.type === "all" ? "All" : `${filterMode.type}: ${filterMode.value}`;

  return (
    <div
      className={cn(
        "river-hd sticky top-0 z-[3] mx-auto w-full max-w-[800px] border-b border-border bg-background px-7 py-2.5",
      )}
    >
      <div className="river-tabs" role="tablist" aria-label="Story views">
        <span className="river-tab active" role="tab" aria-selected="true">
          <RiverIcon /> River
        </span>
        <span className="river-tab" role="tab" aria-selected="false">
          <ListIcon /> List
        </span>
      </div>
      <div className="river-hd-spacer" />
      <div className="river-actions" ref={menuRootRef}>
        <span className="river-meta mono">
          {openCount} open · {workspaceCount} in workspace
        </span>
        <div className="river-menu-wrap">
          <button
            className={cn("river-act", filterMode.type !== "all" && "river-act-active")}
            type="button"
            title={`Filter: ${filterLabel}`}
            aria-label="Filter"
            aria-expanded={openMenu === "filter"}
            disabled={!filterEnabled}
            onClick={() => {
              setOpenMenu((prev) => (prev === "filter" ? null : "filter"));
              setOpenSubmenu(null);
            }}
          >
            <FilterIcon />
          </button>
          {openMenu === "filter" && filterEnabled && (
            <div className="river-menu" role="menu" aria-label="Filter options">
              <button
                className={cn("river-menu-item", filterMode.type === "all" && "is-active")}
                type="button"
                onClick={() => {
                  onFilterChange({ type: "all" });
                  setOpenMenu(null);
                  setOpenSubmenu(null);
                }}
              >
                All
              </button>
              <div className="river-submenu-wrap">
                <button
                  className={cn("river-menu-item river-menu-item-has-sub", filterMode.type === "status" && "is-active")}
                  type="button"
                  onClick={() => setOpenSubmenu((prev) => (prev === "status" ? null : "status"))}
                >
                  Status <span className="river-menu-arrow">›</span>
                </button>
                {openSubmenu === "status" && (
                  <div className="river-submenu">
                    {statusValues.length === 0 ? (
                      <div className="river-menu-item river-menu-item-empty">No status values</div>
                    ) : (
                      statusValues.map((value) => (
                        <button
                          key={`status-${value}`}
                          className={cn(
                            "river-menu-item",
                            filterMode.type === "status" && filterMode.value === value && "is-active",
                          )}
                          type="button"
                          onClick={() => {
                            onFilterChange({ type: "status", value });
                            setOpenMenu(null);
                            setOpenSubmenu(null);
                          }}
                        >
                          {value}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              <div className="river-submenu-wrap">
                <button
                  className={cn("river-menu-item river-menu-item-has-sub", filterMode.type === "author" && "is-active")}
                  type="button"
                  onClick={() => setOpenSubmenu((prev) => (prev === "author" ? null : "author"))}
                >
                  Author <span className="river-menu-arrow">›</span>
                </button>
                {openSubmenu === "author" && (
                  <div className="river-submenu">
                    {authorValues.length === 0 ? (
                      <div className="river-menu-item river-menu-item-empty">No author values</div>
                    ) : (
                      authorValues.map((value) => (
                        <button
                          key={`author-${value}`}
                          className={cn(
                            "river-menu-item",
                            filterMode.type === "author" && filterMode.value === value && "is-active",
                          )}
                          type="button"
                          onClick={() => {
                            onFilterChange({ type: "author", value });
                            setOpenMenu(null);
                            setOpenSubmenu(null);
                          }}
                        >
                          {value}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="river-menu-wrap">
          <button
            className="river-act"
            type="button"
            title={`Sort: ${sortMode.field} ${sortMode.direction === "desc" ? "newest to oldest" : "oldest to newest"}`}
            aria-label="Sort"
            aria-expanded={openMenu === "sort"}
            disabled={!sortEnabled}
            onClick={() => setOpenMenu((prev) => (prev === "sort" ? null : "sort"))}
          >
            <ListIcon />
          </button>
          {openMenu === "sort" && sortEnabled && (
            <div className="river-menu" role="menu" aria-label="Sort options">
              <button
                className={cn(
                  "river-menu-item",
                  sortMode.field === "updated" && sortMode.direction === "desc" && "is-active",
                )}
                type="button"
                onClick={() => {
                  onSortChange({ field: "updated", direction: "desc" });
                  setOpenMenu(null);
                }}
              >
                Updated: Newest → Oldest
              </button>
              <button
                className={cn(
                  "river-menu-item",
                  sortMode.field === "updated" && sortMode.direction === "asc" && "is-active",
                )}
                type="button"
                onClick={() => {
                  onSortChange({ field: "updated", direction: "asc" });
                  setOpenMenu(null);
                }}
              >
                Updated: Oldest → Newest
              </button>
              <button
                className={cn(
                  "river-menu-item",
                  sortMode.field === "created" && sortMode.direction === "desc" && "is-active",
                )}
                type="button"
                onClick={() => {
                  onSortChange({ field: "created", direction: "desc" });
                  setOpenMenu(null);
                }}
              >
                Created: Newest → Oldest
              </button>
              <button
                className={cn(
                  "river-menu-item",
                  sortMode.field === "created" && sortMode.direction === "asc" && "is-active",
                )}
                type="button"
                onClick={() => {
                  onSortChange({ field: "created", direction: "asc" });
                  setOpenMenu(null);
                }}
              >
                Created: Oldest → Newest
              </button>
            </div>
          )}
        </div>
        <button className="river-act" type="button" title="More" aria-label="More actions">
          <MoreIcon />
        </button>
        <button
          className="river-act river-act-new"
          type="button"
          title="New note"
          aria-label="New note"
          onClick={createNewNote}
        >
          <PlusIcon />
        </button>
      </div>
    </div>
  );
}

// ─── Sidebar ────────────────────────────────────────────────────────────────

interface SidebarProps {
  activeTiddler: string;
  inboxCount: number;
  remindersCount: number;
  reviewCount: number;
  journalMode: boolean;
  navigate: (title: string) => void;
  /** Replace the story river with this tiddler only (close all others). */
  navigateOpenSolo: (title: string) => void;
  navigateHome: () => void;
  onOpenJournal: () => void;
}

interface InspectorPanelProps {
  focusedTitle: string;
  navigate: (title: string) => void;
  className?: string;
}

interface InspectorProps extends Omit<InspectorPanelProps, "className"> {
  /** The tiddler whose details sheet is open, or "". Phone only. */
  detailsTitle: string;
  closeDetails: () => void;
}

type InspectorTab = "info" | "links";

interface TagsGroupProps {
  userTiddlers: string[];
  navigate: (title: string) => void;
}

function TagTreeItem({
  node,
  depth,
  navigate,
  openNodes,
  setOpenNodes,
}: {
  node: TagTreeNode;
  depth: number;
  navigate: (title: string) => void;
  openNodes: Set<string>;
  setOpenNodes: (next: Set<string>) => void;
}): ReactElement {
  const hasChildren = node.children.length > 0;
  const isOpen = openNodes.has(node.path);

  return (
    <>
      <div
        className="relative flex items-center h-[26px] gap-1.5 pr-2.5 text-[12.5px] text-foreground/75 cursor-pointer select-none hover:bg-foreground/[0.04]"
        style={{ paddingLeft: `${0.5 + depth * 0.75}rem` }}
        onClick={() => navigate(node.path)}
      >
        {hasChildren ? (
          <button
            type="button"
            className={cn(
              "mr-0.5 inline-grid size-[14px] shrink-0 place-items-center bg-transparent border-0 p-0 transition-transform duration-150 text-muted-foreground",
              !isOpen && "-rotate-90",
            )}
            onClick={(event) => {
              event.stopPropagation();
              const next = new Set(openNodes);
              if (isOpen) next.delete(node.path);
              else next.add(node.path);
              setOpenNodes(next);
            }}
          >
            <ChevronIcon />
          </button>
        ) : (
          <span className="inline-block size-[14px] shrink-0" />
        )}
        <span className="size-[7px] shrink-0 rounded-[2px] bg-muted-foreground/70" />
        <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{node.path}</span>
        <span className="text-[10.5px] text-muted-foreground/75 tabular-nums">{node.totalCount}</span>
      </div>
      {hasChildren &&
        isOpen &&
        node.children.map((child) => (
          <TagTreeItem
            key={child.path}
            node={child}
            depth={depth + 1}
            navigate={navigate}
            openNodes={openNodes}
            setOpenNodes={setOpenNodes}
          />
        ))}
    </>
  );
}

function TagsGroup({ userTiddlers, navigate }: TagsGroupProps): ReactElement {
  const [open, setOpen] = useState(true);
  const [openNodes, setOpenNodes] = useState<Set<string>>(new Set());
  const wiki = $tw.wiki;

  const tagToTitles = new Map<string, string[]>();
  for (const title of userTiddlers) {
    const fields = wiki.getTiddler(title)?.fields;
    const tags = parseTwList(fields?.tags).filter(
      (tag) => tag && !tag.startsWith("$:/") && tag !== INBOX_LABEL && tag !== HOME_TITLE,
    );
    for (const tag of tags) {
      if (!tagToTitles.has(tag)) tagToTitles.set(tag, []);
      tagToTitles.get(tag)!.push(title);
    }
  }
  const tagTree = buildTagTree(tagToTitles);

  if (tagTree.length === 0) return <></>;

  return (
    <div className="flex flex-col mb-1">
      <button
        type="button"
        className="flex items-center h-6 w-full gap-1.5 pl-2 pr-2.5 text-[10.5px] font-semibold tracking-[0.06em] uppercase text-muted-foreground/75 select-none cursor-pointer bg-transparent border-0 text-left"
        onClick={() => setOpen(!open)}
      >
        <span
          className={cn(
            "grid size-3 shrink-0 place-items-center transition-transform duration-150",
            !open && "-rotate-90",
          )}
        >
          <ChevronIcon />
        </span>
        Tags
      </button>
      {open &&
        tagTree.map((node) => (
          <TagTreeItem
            key={node.path}
            node={node}
            depth={0}
            navigate={navigate}
            openNodes={openNodes}
            setOpenNodes={setOpenNodes}
          />
        ))}
    </div>
  );
}

/** False when the plugin that ships `title` is disabled, so its shadow view is gone. */
function hasView(title: string): boolean {
  return $tw.wiki.tiddlerExists(title) || $tw.wiki.isShadowTiddler(title);
}

const setSidebarDrawerOpen = (open: boolean): void => {
  window.dispatchEvent(new CustomEvent(SIDEBAR_DRAWER_EVENT, { detail: open }));
};

/** Wraps a sidebar action so that it also closes the phone drawer. */
const closingDrawer =
  <Args extends unknown[]>(action: (...args: Args) => void) =>
  (...args: Args): void => {
    setSidebarDrawerOpen(false);
    action(...args);
  };

function SidebarDrawerListener(): null {
  const { setOpenMobile } = useSidebar();
  useEffect(() => {
    const onDrawer = (event: Event) => setOpenMobile((event as CustomEvent<boolean>).detail);
    window.addEventListener(SIDEBAR_DRAWER_EVENT, onDrawer);
    return () => window.removeEventListener(SIDEBAR_DRAWER_EVENT, onDrawer);
  }, [setOpenMobile]);
  return null;
}

function Sidebar({
  activeTiddler,
  inboxCount,
  remindersCount,
  reviewCount,
  journalMode,
  navigate,
  navigateOpenSolo,
  navigateHome,
  onOpenJournal,
}: SidebarProps): ReactElement {
  const isMobile = useIsMobile();
  const wiki = $tw.wiki;
  const trashed = trashedTitleSet(wiki);

  const userTiddlers = wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .filter((t) => !trashed.has(t));

  return (
    <SidebarProvider className={cn("shrink-0", isMobile ? "w-0" : "w-[248px]")}>
      <SidebarDrawerListener />
      <ShadcnSidebar collapsible={isMobile ? "offcanvas" : "none"} className="border-r border-sidebar-border">
        <SidebarContent className="pt-1">
          <SidebarMenu>
            {hasView(HOME_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:home">
                <SidebarMenuButton isActive={activeTiddler === HOME_VIEW_TITLE} onClick={navigateHome}>
                  <DocIcon />
                  <span>Home</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(INBOX_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:inbox">
                <SidebarMenuButton
                  isActive={activeTiddler === INBOX_VIEW_TITLE}
                  onClick={() => navigateOpenSolo(INBOX_VIEW_TITLE)}
                >
                  <DocIcon />
                  <span>Inbox</span>
                </SidebarMenuButton>
                {inboxCount > 0 && <SidebarMenuBadge>{inboxCount}</SidebarMenuBadge>}
              </SidebarMenuItem>
            )}
            {hasView(REMINDERS_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:reminders">
                <SidebarMenuButton
                  isActive={activeTiddler === REMINDERS_VIEW_TITLE}
                  onClick={() => navigateOpenSolo(REMINDERS_VIEW_TITLE)}
                >
                  <DocIcon />
                  <span>Reminders</span>
                </SidebarMenuButton>
                {remindersCount > 0 && <SidebarMenuBadge>{remindersCount}</SidebarMenuBadge>}
              </SidebarMenuItem>
            )}
            {hasView(SRS_REVIEW_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:review">
                <SidebarMenuButton
                  isActive={activeTiddler === SRS_REVIEW_VIEW_TITLE}
                  aria-label="Review view"
                  onClick={() => navigateOpenSolo(SRS_REVIEW_VIEW_TITLE)}
                >
                  <DocIcon />
                  <span>Review</span>
                </SidebarMenuButton>
                {reviewCount > 0 && <SidebarMenuBadge>{reviewCount}</SidebarMenuBadge>}
              </SidebarMenuItem>
            )}
            {hasView(JOURNAL_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:journal">
                <SidebarMenuButton isActive={journalMode} onClick={onOpenJournal}>
                  <DocIcon />
                  <span>Journal</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(ALL_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:all">
                <SidebarMenuButton
                  isActive={activeTiddler === ALL_VIEW_TITLE}
                  onClick={() => navigateOpenSolo(ALL_VIEW_TITLE)}
                >
                  <DocIcon />
                  <span>All</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(CALENDAR_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:calendar">
                <SidebarMenuButton
                  isActive={activeTiddler === CALENDAR_VIEW_TITLE}
                  aria-label="Calendar view"
                  onClick={() => navigateOpenSolo(CALENDAR_VIEW_TITLE)}
                >
                  <CalendarIcon />
                  <span>Calendar</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(ZETTELKASTEN_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:zettelkasten">
                <SidebarMenuButton
                  isActive={activeTiddler === ZETTELKASTEN_VIEW_TITLE}
                  onClick={() => navigateOpenSolo(ZETTELKASTEN_VIEW_TITLE)}
                >
                  <DocIcon />
                  <span>Zettelkasten</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(TREE_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:trees">
                <SidebarMenuButton
                  isActive={activeTiddler === TREE_VIEW_TITLE}
                  onClick={() => navigateOpenSolo(TREE_VIEW_TITLE)}
                >
                  <TreeIcon />
                  <span>Trees</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(CANVAS_PANE_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:canvas">
                <SidebarMenuButton
                  isActive={wiki.getTiddlerText(CANVAS_OPEN_STATE_TITLE, "").trim() !== ""}
                  onClick={closingDrawer(() => openCanvasPane())}
                >
                  <CanvasIcon />
                  <span>Canvas</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(WORKFLOWS_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:workflows">
                <SidebarMenuButton
                  isActive={activeTiddler === WORKFLOWS_VIEW_TITLE}
                  aria-label="Workflows view"
                  onClick={() => navigateOpenSolo(WORKFLOWS_VIEW_TITLE)}
                >
                  <WorkflowIcon />
                  <span>Workflows</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(BOARD_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:board">
                <SidebarMenuButton
                  isActive={activeTiddler === BOARD_VIEW_TITLE}
                  aria-label="Agent board"
                  onClick={() => navigateOpenSolo(BOARD_VIEW_TITLE)}
                >
                  <AgentsIcon />
                  <span>Board</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            <Anchor name="sidebar-nav" as="li" />
          </SidebarMenu>
          <SidebarSeparator />
          <TagsGroup userTiddlers={userTiddlers} navigate={navigate} />
        </SidebarContent>
        <SidebarFooter className="p-0">
          <SidebarSeparator className="mx-0 w-full" />
          <SidebarMenu className="p-1">
            <Anchor name="sidebar-footer" as="li" />
            {hasView(TRASH_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:trash">
                <SidebarMenuButton
                  isActive={activeTiddler === TRASH_VIEW_TITLE}
                  aria-label="Trash view"
                  onClick={() => navigateOpenSolo(TRASH_VIEW_TITLE)}
                >
                  <TrashIcon />
                  <span>Trash</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            <SidebarMenuItem data-tiddly-part="sidebar:settings">
              <SidebarMenuButton
                onClick={closingDrawer(() => window.parent.postMessage({ type: "tiddly:open-settings" }, "*"))}
              >
                <SettingsIcon />
                <span>Settings</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </ShadcnSidebar>
    </SidebarProvider>
  );
}

function isEligibleFocusedTiddler(wiki: typeof $tw.wiki, title: string): boolean {
  if (!title || title.startsWith("$:/")) return false;
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return false;
  return !tiddler.fields["draft.of"];
}

function getWordCount(text: string): number {
  const words = text.trim().match(/\S+/g);
  return words ? words.length : 0;
}

function formatReadTime(wordCount: number): string {
  const wpm = 240;
  if (wordCount <= 0) return "0m";
  const minutes = Math.max(1, Math.ceil(wordCount / wpm));
  return `${minutes}m`;
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildBacklinkSnippet(text: string, focusedTitle: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (!compact) return "No preview available.";
  const pattern = new RegExp(
    `\\[\\[([^\\]]*${escapeForRegExp(focusedTitle)}[^\\]]*)\\]\\]|${escapeForRegExp(focusedTitle)}`,
    "i",
  );
  const match = pattern.exec(compact);
  if (!match) return compact.length > 120 ? `${compact.slice(0, 117)}...` : compact;
  const start = Math.max(0, match.index - 48);
  const end = Math.min(compact.length, match.index + match[0].length + 48);
  const excerpt = compact.slice(start, end).trim();
  return `${start > 0 ? "... " : ""}${excerpt}${end < compact.length ? " ..." : ""}`;
}

function InspectorTimestampValue({
  label,
  timestamp,
}: {
  label: string;
  timestamp: { display: string; full: string };
}): ReactElement {
  if (!timestamp.full || timestamp.full === "—") {
    return <span className="v">{timestamp.display}</span>;
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="v h-auto cursor-pointer justify-start px-1.5 py-0.5 text-left text-[11.5px] leading-[1.5]"
          aria-label={`${label} timestamp details`}
          title="Click to view full timestamp"
        >
          {timestamp.display}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto max-w-[280px] px-2 py-1.5 text-[11px] leading-[1.35] break-all">
        {timestamp.full}
      </PopoverContent>
    </Popover>
  );
}

let agentStore: AgentStore | null = null;
let coordinator: ReturnType<typeof createCoordinator> | null = null;

const rolePrompt = (chat: AgentChat) =>
  chat.kind === "orchestrator"
    ? orchestratorPrompt()
    : chat.kind === "task"
      ? `${MEMORY_INSTRUCTIONS}\n${subagentPrompt(chat.title)}`
      : MEMORY_INSTRUCTIONS;

const restoreOrchestrator = (store: AgentStore) => store.addChat(orchestratorChat($tw.wiki));

/**
 * One store per page, so agent runs survive their windows closing. It starts with the
 * pinned orchestrator, restored from its saved history and saved again after every turn,
 * and a coordinator that runs the board's task cards.
 */
const getAgentStore = (api: TiddlyAiApi): AgentStore => {
  if (agentStore) return agentStore;
  const store = createAgentStore(api, {
    systemPrompt: (chat) => {
      const focused = $tw.wiki.filterTiddlers("[list[$:/StoryList]]")[0];
      const board =
        chat.kind === "task" ? "" : `\n${boardPrompt(chat, agentStore?.getSnapshot() ?? [], readTasks($tw.wiki))}`;
      const base = `${WIKI_SYSTEM_PROMPT}\n${PLUGIN_INSTRUCTIONS}\n${rolePrompt(chat)}${board}\n${OPTIONS_INSTRUCTIONS}`;
      return focused ? `${base}\nThe user is viewing the tiddler "${focused}".` : base;
    },
    onTurnComplete: (chat) => {
      if (chat.kind === "orchestrator") saveOrchestrator($tw.wiki, $tw.Tiddler, chat);
      coordinator?.handleTurnComplete(chat);
    },
    onToolUse: (chat, name, input) => coordinator?.applyTool(chat, name, input),
  });
  restoreOrchestrator(store);
  coordinator = createCoordinator({ wiki: $tw.wiki, Tiddler: $tw.Tiddler, store });
  agentStore = store;
  return store;
};

/**
 * Starts todo cards as they appear, restores the orchestrator once its history loads,
 * and moves it to the provider chosen in Settings.
 */
const watchAgentBoard = (api: TiddlyAiApi) => {
  // No wiki when the bundle is evaluated outside a booted TiddlyWiki (e.g. the bundler test).
  $tw.wiki?.addEventListener("change", (changes) => {
    if (agentStore && changes[ORCHESTRATOR_HISTORY_TITLE]) {
      const current = agentStore.getSnapshot().find((chat) => chat.kind === "orchestrator");
      if (current && !current.running && current.messages.length === 0) restoreOrchestrator(agentStore);
    }
    if (agentStore && changes[ORCHESTRATOR_PROVIDER_TITLE]) {
      const provider = readOrchestratorProvider($tw.wiki);
      if (agentStore.getSnapshot()[0]?.provider !== provider) {
        agentStore.stop("orchestrator");
        restoreOrchestrator(agentStore);
      }
    }
    if (readTasks($tw.wiki).some((task) => task.status === "todo" || task.status === "running")) {
      getAgentStore(api);
      coordinator?.tick();
    }
  });
  // Keeps leases of live runs fresh and requeues cards whose run died, e.g. with the app.
  if ($tw.wiki) {
    setInterval(() => {
      if (!readTasks($tw.wiki).some((task) => task.status === "running")) return;
      getAgentStore(api);
      coordinator?.renew();
      coordinator?.tick();
    }, LEASE_MS / 5);
  }
};

/** The right-hand pane on desktop; on a phone, a sheet opened from a tiddler's More menu. */
function Inspector({ focusedTitle, detailsTitle, closeDetails, navigate }: InspectorProps): ReactElement {
  const isMobile = useIsMobile();
  if (!isMobile)
    return <InspectorPanel focusedTitle={focusedTitle} navigate={navigate} className="w-[304px] shrink-0 border-l" />;
  return (
    <Sheet open={detailsTitle !== ""} onOpenChange={(open) => !open && closeDetails()}>
      <SheetContent side="bottom" className="max-h-[75vh] gap-0 rounded-t-xl">
        <SheetHeader>
          <SheetTitle>Details</SheetTitle>
          <SheetDescription className="sr-only">Properties, tags and backlinks of this tiddler.</SheetDescription>
        </SheetHeader>
        <InspectorPanel
          focusedTitle={detailsTitle || focusedTitle}
          navigate={(title) => {
            closeDetails();
            navigate(title);
          }}
          className="min-h-0"
        />
      </SheetContent>
    </Sheet>
  );
}

function InspectorPanel({ focusedTitle, navigate, className }: InspectorPanelProps): ReactElement {
  const [tab, setTab] = useState<InspectorTab>("info");
  if (focusedTitle === GRAPH_VIEW_TITLE) {
    return <GraphInspector navigate={navigate} />;
  }
  const wiki = $tw.wiki;
  const hasFocus = isEligibleFocusedTiddler(wiki, focusedTitle);

  const effectiveTab = hasFocus ? tab : null;

  const focused = hasFocus ? wiki.getTiddler(focusedTitle) : undefined;
  const fields = focused?.fields ?? {};
  const rawText = String(fields.text ?? "");
  const wordCount = getWordCount(rawText);

  const tagsField = fields.tags;
  const tags = parseTwList(tagsField).filter((tag) => tag && !tag.startsWith("$:/"));
  const createdTimestamp = formatInspectorTimestamp(fields.created);
  const modifiedTimestamp = formatInspectorTimestamp(fields.modified);

  const backlinkTitles = hasFocus
    ? wiki
        .getTiddlerBacklinks(focusedTitle)
        .filter((title) => isEligibleFocusedTiddler(wiki, title))
        .sort((a, b) => a.localeCompare(b))
    : [];

  return (
    <aside className={cn("flex flex-col overflow-hidden border-border bg-background", className)}>
      <Tabs className="insp-tabs">
        <TabsTrigger
          active={effectiveTab === "info"}
          className="insp-tab"
          disabled={!hasFocus}
          onClick={() => setTab("info")}
        >
          <InfoIcon /> Info
        </TabsTrigger>
        <TabsTrigger
          active={effectiveTab === "links"}
          className="insp-tab"
          disabled={!hasFocus}
          onClick={() => setTab("links")}
        >
          <LinkIcon /> Backlinks <Badge className="ct">{backlinkTitles.length}</Badge>
        </TabsTrigger>
      </Tabs>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {effectiveTab === "info" && (
          <>
            <Card className="insp-sect">
              <CardHeader className="insp-sect-hd">Properties</CardHeader>
              <CardContent>
                <div className="insp-row">
                  <span className="k">Title</span>
                  <span className="v">{focusedTitle}</span>
                </div>
                <div className="insp-row">
                  <span className="k">Path</span>
                  <span className="v mono">{focusedTitle}</span>
                </div>
                <div className="insp-row">
                  <span className="k">Type</span>
                  <span className="v mono">{String(fields.type ?? "text/vnd.tiddlywiki")}</span>
                </div>
                <div className="insp-row">
                  <span className="k">Created</span>
                  <InspectorTimestampValue label="Created" timestamp={createdTimestamp} />
                </div>
                <div className="insp-row">
                  <span className="k">Modified</span>
                  <InspectorTimestampValue label="Modified" timestamp={modifiedTimestamp} />
                </div>
                <div className="insp-row">
                  <span className="k">Words</span>
                  <span className="v mono">{wordCount}</span>
                </div>
                <div className="insp-row">
                  <span className="k">Read time</span>
                  <span className="v mono">{formatReadTime(wordCount)}</span>
                </div>
              </CardContent>
            </Card>
            <Card className="insp-sect">
              <CardHeader className="insp-sect-hd">Tags</CardHeader>
              <CardContent>
                {tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {tags.map((tag) => (
                      <Button variant="ghost" key={tag} className="tag" onClick={() => navigate(tag)}>
                        {tag}
                      </Button>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11.5px] leading-[1.5] text-muted-foreground">No tags</div>
                )}
              </CardContent>
            </Card>
          </>
        )}

        {effectiveTab === "links" && (
          <Card className="insp-sect">
            <CardHeader className="insp-sect-hd">{backlinkTitles.length} references</CardHeader>
            <CardContent>
              {backlinkTitles.length === 0 ? (
                <div className="text-[11.5px] leading-[1.5] text-muted-foreground">No backlinks yet.</div>
              ) : (
                backlinkTitles.map((title) => {
                  const sourceText = String(wiki.getTiddler(title)?.fields?.text ?? "");
                  return (
                    <div key={title} className="bl-item" onClick={() => navigate(title)}>
                      <div className="bl-item-title">
                        <span className="ico">
                          <DocIcon />
                        </span>{" "}
                        {title}
                      </div>
                      <div className="bl-item-ctx">{buildBacklinkSnippet(sourceText, focusedTitle)}</div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        )}

        {!hasFocus && <div className="p-4 text-[11.5px] text-muted-foreground">Open a tiddler to see its details.</div>}
      </div>
    </aside>
  );
}

function AgentsIcon() {
  return (
    <svg
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="1.5" y="3" width="11" height="8" rx="1.5" />
      <path d="M4 6.2l1.6 1.3L4 8.8" />
      <path d="M7.2 8.8h2.6" />
    </svg>
  );
}

function DocIcon() {
  return (
    <span className="grid size-[14px] shrink-0 place-items-center text-muted-foreground [&_svg]:size-[13px]">
      <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2" y="1" width="10" height="12" rx="1" />
        <line x1="4" y1="5" x2="10" y2="5" />
        <line x1="4" y1="8" x2="10" y2="8" />
        <line x1="4" y1="11" x2="7" y2="11" />
      </svg>
    </span>
  );
}

function CanvasIcon() {
  return (
    <span className="grid size-[14px] shrink-0 place-items-center text-muted-foreground [&_svg]:size-[13px]">
      <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <rect x="1.5" y="1.5" width="5" height="4" rx="0.8" />
        <rect x="7.5" y="8.5" width="5" height="4" rx="0.8" />
        <path d="M6.5 3.5h3v5" />
      </svg>
    </span>
  );
}

function TreeIcon() {
  return (
    <span className="grid size-[14px] shrink-0 place-items-center text-muted-foreground [&_svg]:size-[13px]">
      <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <rect x="1.5" y="1.5" width="4" height="3" rx="0.6" />
        <rect x="8.5" y="1.5" width="4" height="3" rx="0.6" />
        <rect x="5" y="9.5" width="4" height="3" rx="0.6" />
        <path d="M3.5 4.5v2a1 1 0 001 1h1M10.5 4.5v2a1 1 0 01-1 1h-1M7 7.5v2" />
      </svg>
    </span>
  );
}

function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 10 10"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 3.5L5 6.5L8 3.5" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <span className="grid size-[14px] shrink-0 place-items-center text-muted-foreground [&_svg]:size-[13px]">
      <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <rect x="1.5" y="2.5" width="11" height="10" rx="1" />
        <line x1="1.5" y1="5.5" x2="12.5" y2="5.5" />
        <line x1="4" y1="1.2" x2="4" y2="3.5" />
        <line x1="10" y1="1.2" x2="10" y2="3.5" />
      </svg>
    </span>
  );
}

function TrashIcon() {
  return (
    <span className="grid size-[14px] shrink-0 place-items-center text-muted-foreground [&_svg]:size-[13px]">
      <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M3.5 4.5v8h7v-8M5.5 4.5V3a1 1 0 011-1h1a1 1 0 011 1v1.5M2 4.5h10" />
        <path d="M5.5 7.5v3M8.5 7.5v3" />
      </svg>
    </span>
  );
}

function WorkflowIcon() {
  return (
    <span className="grid size-[14px] shrink-0 place-items-center text-muted-foreground [&_svg]:size-[13px]">
      <svg
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M8 1L3 7.5h3.5L6 13l5-6.5H7.5L8 1z" />
      </svg>
    </span>
  );
}

function SettingsIcon() {
  return (
    <span className="grid size-[14px] shrink-0 place-items-center text-muted-foreground [&_svg]:size-[13px]">
      <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <circle cx="7" cy="7" r="2" />
        <path d="M7 1v1.5M7 11.5V13M1 7h1.5M11.5 7H13M2.6 2.6l1.1 1.1M10.3 10.3l1.1 1.1M2.6 11.4l1.1-1.1M10.3 3.7l1.1-1.1" />
      </svg>
    </span>
  );
}

function InfoIcon() {
  return (
    <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="7" cy="7" r="5.5" />
      <path d="M7 6v3M7 4h.01" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5.5 8.5l3-3" />
      <path d="M4.2 9.8l-1.1 1.1a2 2 0 102.8 2.8L7 12.6" />
      <path d="M9.8 4.2l1.1-1.1a2 2 0 10-2.8-2.8L7 1.4" />
    </svg>
  );
}

function RiverIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <rect x="3" y="11" width="18" height="4" rx="1" />
      <rect x="3" y="18" width="18" height="3" rx="1" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <line x1="7" y1="6" x2="20" y2="6" />
      <line x1="7" y1="12" x2="20" y2="12" />
      <line x1="7" y1="18" x2="20" y2="18" />
      <circle cx="4" cy="6" r="0.8" fill="currentColor" />
      <circle cx="4" cy="12" r="0.8" fill="currentColor" />
      <circle cx="4" cy="18" r="0.8" fill="currentColor" />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 6h16l-6 7v5l-4-2v-3L4 6z" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor">
      <circle cx="6" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18" cy="12" r="1.6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

const RIVER_FILTER_MODE_TITLE = "$:/state/tiddly-ui/river/filter";
const RIVER_SORT_MODE_TITLE = "$:/state/tiddly-ui/river/sort";
const RIVER_FILTER_BACKUP_TITLE = "$:/state/tiddly-ui/river/filter-backup";
const RIVER_STORY_TITLE = "$:/StoryList";
const GRAPH_LOCKED_BODY_CLASS = "tiddly-graph-locked";
const GRAPH_LOCK_STATE_TITLE = "$:/state/tiddly-ui/graph/locked";

function parseTwListField(raw: unknown): string[] {
  return parseTwList(raw).filter(Boolean);
}

function dedupeTitles(titles: string[]): string[] {
  return [...new Set(titles)];
}

function getStoryTitles(wiki: typeof $tw.wiki): string[] {
  return dedupeTitles(wiki.getTiddlerList(RIVER_STORY_TITLE));
}

function isGraphLocked(storyTitles: readonly string[]): boolean {
  return storyTitles.length === 1 && storyTitles[0] === GRAPH_VIEW_TITLE;
}

function storyContainsGraph(storyTitles: readonly string[]): boolean {
  return storyTitles.includes(GRAPH_VIEW_TITLE);
}

function applyGraphLockedUi(locked: boolean): void {
  const controls = document.querySelectorAll<HTMLElement>(".tc-tiddler-controls");
  controls.forEach((element) => {
    if (locked) element.setAttribute("hidden", "true");
    else element.removeAttribute("hidden");
  });
  const buttonSelectors = [
    'button[aria-label="New note"]',
    'button[aria-label="Filter"]',
    'button[aria-label="Sort"]',
    'button[aria-label="More actions"]',
    'button[aria-label="Mark done"]',
    'button[aria-label="Move to trash"]',
    'button[title="Mark done"]',
    'button[title="Move to trash"]',
  ];
  buttonSelectors.forEach((selector) => {
    const buttons = document.querySelectorAll<HTMLElement>(selector);
    buttons.forEach((button) => {
      if (locked) button.setAttribute("hidden", "true");
      else button.removeAttribute("hidden");
    });
  });
}

function writeStringState(title: string, text: string): void {
  const previous = $tw.wiki.getTiddler(title);
  $tw.wiki.addTiddler(new $tw.Tiddler(previous, { title, text }));
}

function isGraphLockStateEnabled(wiki: typeof $tw.wiki): boolean {
  return wiki.getTiddlerText(GRAPH_LOCK_STATE_TITLE, "").trim() === "yes";
}

function extractStatusCandidates(fields: Record<string, unknown>): string[] {
  const values = new Set<string>();
  const direct = String(fields.status ?? "").trim();
  if (direct) values.add(direct);
  const tags = parseTwList(fields.tags);
  for (const tag of tags) {
    if (tag.startsWith("status/")) values.add(tag.slice("status/".length).trim());
    else if (tag.startsWith("status:")) values.add(tag.slice("status:".length).trim());
  }
  return [...values].filter(Boolean);
}

function extractAuthorCandidates(fields: Record<string, unknown>): string[] {
  const values = new Set<string>();
  const direct = String(fields.author ?? "").trim();
  if (direct) values.add(direct);
  const creator = String(fields.creator ?? "").trim();
  if (creator) values.add(creator);
  return [...values].filter(Boolean);
}

// ─── ReactWidget base ────────────────────────────────────────────────────────

class ReactWidget extends BaseWidget {
  protected _root: Root | null = null;

  protected renderReact(): ReactElement {
    return <></>;
  }

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this._root = createRoot(container);
    this._root.render(this.renderReact());
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const significant = Object.keys(changedTiddlers).some(
      (t) => !t.startsWith("$:/temp/") && !t.startsWith("$:/state/popup/"),
    );
    if (significant) {
      this._root?.render(this.renderReact());
    }
    return false;
  }

  onDestroy(): void {
    this._root?.unmount();
    this._root = null;
  }

  protected navigate = (title: string): void => {
    if (title !== GRAPH_VIEW_TITLE && isGraphLocked(getStoryTitles($tw.wiki))) {
      writeStringState(GRAPH_LOCK_STATE_TITLE, "yes");
      this.navigateOpenSolo(GRAPH_VIEW_TITLE);
      return;
    }
    if (title !== HOME_VIEW_TITLE) {
      this.dispatchEvent({
        type: "tm-close-tiddler",
        param: HOME_VIEW_TITLE,
        tiddlerTitle: HOME_VIEW_TITLE,
      });
    }
    if (title !== TRASH_VIEW_TITLE) {
      this.dispatchEvent({
        type: "tm-close-tiddler",
        param: TRASH_VIEW_TITLE,
        tiddlerTitle: TRASH_VIEW_TITLE,
      });
    }
    if (title !== INBOX_VIEW_TITLE) {
      this.dispatchEvent({
        type: "tm-close-tiddler",
        param: INBOX_VIEW_TITLE,
        tiddlerTitle: INBOX_VIEW_TITLE,
      });
    }
    if (title !== ALL_VIEW_TITLE) {
      this.dispatchEvent({
        type: "tm-close-tiddler",
        param: ALL_VIEW_TITLE,
        tiddlerTitle: ALL_VIEW_TITLE,
      });
    }
    if (title !== GRAPH_VIEW_TITLE) {
      this.dispatchEvent({
        type: "tm-close-tiddler",
        param: GRAPH_VIEW_TITLE,
        tiddlerTitle: GRAPH_VIEW_TITLE,
      });
    }
    if (title !== TREE_VIEW_TITLE) {
      this.dispatchEvent({
        type: "tm-close-tiddler",
        param: TREE_VIEW_TITLE,
        tiddlerTitle: TREE_VIEW_TITLE,
      });
    }
    if (title !== JOURNAL_VIEW_TITLE) {
      this.dispatchEvent({
        type: "tm-close-tiddler",
        param: JOURNAL_VIEW_TITLE,
        tiddlerTitle: JOURNAL_VIEW_TITLE,
      });
    }
    if (title !== ARCHIVE_LABEL) {
      this.dispatchEvent({
        type: "tm-close-tiddler",
        param: ARCHIVE_LABEL,
        tiddlerTitle: ARCHIVE_LABEL,
      });
    }
    this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  };

  /** Story shows only `title` — same as TW "close others" on that tiddler. */
  protected navigateOpenSolo = (title: string): void => {
    writeStringState(GRAPH_LOCK_STATE_TITLE, title === GRAPH_VIEW_TITLE ? "yes" : "");
    if (
      title === HOME_VIEW_TITLE ||
      title === INBOX_VIEW_TITLE ||
      title === ALL_VIEW_TITLE ||
      title === GRAPH_VIEW_TITLE ||
      title === CALENDAR_VIEW_TITLE ||
      title === TREE_VIEW_TITLE ||
      title === TRASH_VIEW_TITLE ||
      title === ARCHIVE_LABEL
    ) {
      const prev = $tw.wiki.getTiddler(JOURNAL_MODE_STATE_TITLE);
      $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title: JOURNAL_MODE_STATE_TITLE, text: "" }));
    }
    // Ensure the target is opened before closing others; otherwise TW can end up
    // with an empty story river when the target wasn't already open.
    this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    this.dispatchEvent({
      type: "tm-close-other-tiddlers",
      param: title,
      tiddlerTitle: title,
    });
  };

  protected navigateHome = (): void => {
    this.navigateOpenSolo(HOME_VIEW_TITLE);
  };
}

// ─── Header widget ──────────────────────────────────────────────────────────

class HeaderWidget extends ReactWidget {
  private hasNavigateOpenSoloListener = false;

  private onNavigateOpenSolo = (event: Event): void => {
    const detail = (event as CustomEvent<{ title?: unknown }>).detail;
    const title = typeof detail?.title === "string" ? detail.title : "";
    if (!title) return;
    this.navigateOpenSolo(title);
  };

  private ensureNavigateOpenSoloListener = (): void => {
    if (this.hasNavigateOpenSoloListener) return;
    window.addEventListener(NAVIGATE_OPEN_SOLO_EVENT, this.onNavigateOpenSolo as EventListener);
    this.hasNavigateOpenSoloListener = true;
  };

  execute(): void {
    this.ensureNavigateOpenSoloListener();
    super.execute();
  }

  onDestroy(): void {
    if (this.hasNavigateOpenSoloListener) {
      window.removeEventListener(NAVIGATE_OPEN_SOLO_EVENT, this.onNavigateOpenSolo as EventListener);
      this.hasNavigateOpenSoloListener = false;
    }
    super.onDestroy();
  }

  private openCmdk = (): void => {
    window.dispatchEvent(new CustomEvent("tiddly-ui-cmdk-open"));
  };

  private switchToMainWiki = async (): Promise<void> => {
    const bridge = (
      window as typeof window & { __TW_TAURI_BRIDGE__?: { subwiki_switch?: (id?: string | null) => Promise<void> } }
    ).__TW_TAURI_BRIDGE__;
    if (!bridge?.subwiki_switch) return;
    await bridge.subwiki_switch(null);
  };

  private switchToSubwiki = async (id: string): Promise<void> => {
    const bridge = (
      window as typeof window & { __TW_TAURI_BRIDGE__?: { subwiki_switch?: (id?: string | null) => Promise<void> } }
    ).__TW_TAURI_BRIDGE__;
    if (!bridge?.subwiki_switch) return;
    await bridge.subwiki_switch(id);
  };

  private configureActiveSubwiki = async (): Promise<void> => {
    const bridge = (
      window as typeof window & {
        __TW_TAURI_BRIDGE__?: {
          subwiki_list?: () => Promise<{
            mainRootPath?: string;
            activeSubwikiId?: string | null;
            subwikis?: HeaderSubwikiRecord[];
          }>;
          subwiki_configure?: (id: string, name: string, path: string) => Promise<unknown>;
        };
      }
    ).__TW_TAURI_BRIDGE__;
    if (!bridge?.subwiki_list || !bridge.subwiki_configure) return;
    const list = await bridge.subwiki_list();
    const activeId = list.activeSubwikiId;
    if (!activeId) return;
    const activeSubwiki = (list.subwikis ?? []).find((entry) => entry.id === activeId);
    if (!activeSubwiki) return;
    const rootPath = String(list.mainRootPath ?? "");
    const separator = rootPath.includes("\\") ? "\\" : "/";
    const relPath = activeSubwiki.path.replace(/[\\/]/g, separator);
    const fullPath = rootPath ? `${rootPath.replace(/[\\/]+$/, "")}${separator}${relPath}` : activeSubwiki.path;
    window.dispatchEvent(
      new CustomEvent("tiddly:open-configure-subwiki-modal", {
        detail: {
          id: activeSubwiki.id,
          name: activeSubwiki.name,
          path: fullPath,
        },
      }),
    );
  };

  private deleteActiveSubwiki = async (): Promise<void> => {
    const bridge = (
      window as typeof window & {
        __TW_TAURI_BRIDGE__?: {
          subwiki_list?: () => Promise<{ activeSubwikiId?: string | null }>;
          subwiki_delete?: (id: string) => Promise<void>;
        };
      }
    ).__TW_TAURI_BRIDGE__;
    if (!bridge?.subwiki_list || !bridge.subwiki_delete) return;
    const list = await bridge.subwiki_list();
    const activeId = list.activeSubwikiId;
    if (!activeId) return;
    const proceed = window.confirm("Delete active subwiki? This removes the subwiki folder from disk.");
    if (!proceed) return;
    await bridge.subwiki_delete(activeId);
    reloadPage();
  };

  private exportWikis = async (options: {
    subwikiIds: string[];
    mode: "static" | "singleHtml";
    theme: "tiddly-theme" | "vanilla";
  }): Promise<void> => {
    const bridge = (
      window as typeof window & {
        __TW_TAURI_BRIDGE__?: {
          subwiki_export?: (request?: {
            subwikiIds?: string[];
            mode?: "static" | "singleHtml";
            theme?: "tiddly-theme" | "vanilla";
            drawingSvgs?: Record<string, string>;
          }) => Promise<{ outputDir: string; exported: { name: string; path: string }[] }>;
          export_drawing_scenes?: (subwikiIds: string[]) => Promise<string[]>;
          open_directory?: (path: string) => Promise<void>;
        };
      }
    ).__TW_TAURI_BRIDGE__;
    if (!bridge?.subwiki_export) return;
    const drawingSvgs = await collectDrawingSvgs(bridge, options.subwikiIds, () => loadSceneRenderer(require));
    const result = await bridge.subwiki_export({ ...options, drawingSvgs });
    window.postMessage(
      {
        type: "tiddly:export-complete-toast",
        message: `Exported ${result.exported.length} wiki(s)`,
        outputDir: result.outputDir,
      },
      "*",
    );
  };

  protected renderReact(): ReactElement {
    const wiki = $tw.wiki;
    const siteTitle = String(wiki.getTiddler("$:/SiteTitle")?.fields?.text ?? "");
    const currentTiddler = wiki.filterTiddlers("[list[$:/StoryList]]")[0] ?? "";
    return (
      <Header
        siteTitle={siteTitle}
        currentTiddler={currentTiddler}
        navigate={this.navigate}
        navigateOpenSolo={this.navigateOpenSolo}
        openCmdk={this.openCmdk}
        switchToMainWiki={this.switchToMainWiki}
        switchToSubwiki={this.switchToSubwiki}
        configureActiveSubwiki={this.configureActiveSubwiki}
        deleteActiveSubwiki={this.deleteActiveSubwiki}
        exportWikis={this.exportWikis}
      />
    );
  }
}

class RiverHeaderWidget extends ReactWidget {
  private getFilterUniverse = (): string[] => {
    const wiki = $tw.wiki;
    let base = parseTwListField(wiki.getTiddlerText(RIVER_FILTER_BACKUP_TITLE, ""));
    if (base.length === 0) {
      base = this.readStoryList();
    }
    const existing = new Set(wiki.filterTiddlers("[all[tiddlers]]"));
    return base.filter((title) => existing.has(title));
  };

  private listFieldValues = (fieldName: "status" | "author"): string[] => {
    const wiki = $tw.wiki;
    const values = new Set<string>();
    const universe = this.getFilterUniverse();
    const fallbackOpen = this.readStoryList();
    const source = universe.length > 0 ? universe : fallbackOpen;
    for (const title of source) {
      if (title.startsWith("$:/")) continue;
      const fields = wiki.getTiddler(title)?.fields ?? {};
      const candidates = fieldName === "status" ? extractStatusCandidates(fields) : extractAuthorCandidates(fields);
      for (const value of candidates) {
        const clean = value.trim();
        if (clean) values.add(clean);
      }
    }
    return [...values].sort((a, b) => normalizeValue(a).localeCompare(normalizeValue(b)));
  };

  private createNewNote = (): void => {
    window.dispatchEvent(new CustomEvent("tiddly-ui-new-note"));
  };

  private getFilterMode = (): RiverFilterMode => {
    const mode = String($tw.wiki.getTiddlerText(RIVER_FILTER_MODE_TITLE, "all")).trim();
    if (mode === "all") return { type: "all" };
    if (mode.startsWith("status:")) {
      const value = mode.slice("status:".length).trim();
      if (value) return { type: "status", value };
    }
    if (mode.startsWith("author:")) {
      const value = mode.slice("author:".length).trim();
      if (value) return { type: "author", value };
    }
    return { type: "all" };
  };

  private getSortMode = (): RiverSortMode => {
    const mode = String($tw.wiki.getTiddlerText(RIVER_SORT_MODE_TITLE, "updated:desc")).trim();
    const [field, direction] = mode.split(":");
    if ((field === "updated" || field === "created") && (direction === "desc" || direction === "asc")) {
      return { field, direction };
    }
    return { field: "updated", direction: "desc" };
  };

  private setStoryList = (titles: string[]): void => {
    const storyTiddler = $tw.wiki.getTiddler(RIVER_STORY_TITLE);
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: RIVER_STORY_TITLE }, storyTiddler, { list: dedupeTitles(titles) }));
  };

  private readStoryList = (): string[] => {
    return getStoryTitles($tw.wiki);
  };

  private applyRiverView = (requestedFilterMode: RiverFilterMode, requestedSortMode: RiverSortMode): void => {
    const wiki = $tw.wiki;
    const current = this.readStoryList();
    if (current.length === 0) return;

    let base = parseTwListField(wiki.getTiddlerText(RIVER_FILTER_BACKUP_TITLE, ""));
    if (base.length === 0) {
      base = [...current];
      writeStringState(RIVER_FILTER_BACKUP_TITLE, base.join(" "));
    }

    const existing = new Set(wiki.filterTiddlers("[all[tiddlers]]"));
    const liveBase = base.filter((title) => existing.has(title));
    const filtered = liveBase.filter((title) => {
      if (requestedFilterMode.type === "all") return true;
      if (title.startsWith("$:/")) return false;
      const fields = wiki.getTiddler(title)?.fields ?? {};
      const candidates =
        requestedFilterMode.type === "status" ? extractStatusCandidates(fields) : extractAuthorCandidates(fields);
      return candidates.some((candidate) => normalizeValue(candidate) === normalizeValue(requestedFilterMode.value));
    });
    const sorted = [...filtered].sort((a, b) => {
      const aFields = wiki.getTiddler(a)?.fields ?? {};
      const bFields = wiki.getTiddler(b)?.fields ?? {};
      if (requestedSortMode.field === "created") {
        const aCreated = String(aFields.created ?? "");
        const bCreated = String(bFields.created ?? "");
        const byCreated =
          requestedSortMode.direction === "desc" ? bCreated.localeCompare(aCreated) : aCreated.localeCompare(bCreated);
        return byCreated || a.localeCompare(b);
      }
      const aModified = String(aFields.modified ?? "");
      const bModified = String(bFields.modified ?? "");
      const byModified =
        requestedSortMode.direction === "desc"
          ? bModified.localeCompare(aModified)
          : aModified.localeCompare(bModified);
      return byModified || a.localeCompare(b);
    });
    this.setStoryList(sorted);
    const filterState =
      requestedFilterMode.type === "all" ? "all" : `${requestedFilterMode.type}:${requestedFilterMode.value}`;
    writeStringState(RIVER_FILTER_MODE_TITLE, filterState);
    writeStringState(RIVER_SORT_MODE_TITLE, `${requestedSortMode.field}:${requestedSortMode.direction}`);
  };

  private setFilterMode = (nextFilterMode: RiverFilterMode): void => {
    this.applyRiverView(nextFilterMode, this.getSortMode());
  };

  private setSortMode = (nextSortMode: RiverSortMode): void => {
    this.applyRiverView(this.getFilterMode(), nextSortMode);
  };

  protected renderReact(): ReactElement {
    const wiki = $tw.wiki;
    const storyTitles = this.readStoryList();
    const graphLockActive = isGraphLockStateEnabled(wiki);
    if ((graphLockActive || storyContainsGraph(storyTitles)) && !isGraphLocked(storyTitles)) {
      this.setStoryList([GRAPH_VIEW_TITLE]);
    }
    const locked = graphLockActive || isGraphLocked(this.readStoryList());
    document.body.classList.toggle(GRAPH_LOCKED_BODY_CLASS, locked);
    applyGraphLockedUi(locked);
    if (locked) {
      return <></>;
    }
    const trashed = trashedTitleSet(wiki);
    const openCount = wiki.filterTiddlers("[list[$:/StoryList]]").length;
    const workspaceCount = wiki
      .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]]")
      .filter((title) => !trashed.has(title)).length;
    return (
      <RiverHeader
        openCount={openCount}
        workspaceCount={workspaceCount}
        createNewNote={this.createNewNote}
        onFilterChange={this.setFilterMode}
        onSortChange={this.setSortMode}
        filterEnabled={openCount > 0}
        sortEnabled={openCount > 0}
        filterMode={this.getFilterMode()}
        sortMode={this.getSortMode()}
        statusValues={this.listFieldValues("status")}
        authorValues={this.listFieldValues("author")}
      />
    );
  }
}

// ─── Sidebar widget ─────────────────────────────────────────────────────────

class SidebarWidget extends ReactWidget {
  private openJournal = (): void => {
    const wiki = $tw.wiki;
    const prevMode = wiki.getTiddler(JOURNAL_MODE_STATE_TITLE);
    wiki.addTiddler(new $tw.Tiddler(prevMode, { title: JOURNAL_MODE_STATE_TITLE, text: "yes" }));
    const prevPage = wiki.getTiddler("$:/state/tiddly-ui/journal/page");
    wiki.addTiddler(new $tw.Tiddler(prevPage, { title: "$:/state/tiddly-ui/journal/page", text: "1" }));
    const titles = listJournalTitles(wiki, $tw.utils.formatDateString.bind($tw.utils));
    const first = titles[0];
    if (first) this.navigateOpenSolo(first);
    else this.navigateOpenSolo(HOME_VIEW_TITLE);
  };

  protected renderReact(): ReactElement {
    const wiki = $tw.wiki;
    const activeTiddler = wiki.filterTiddlers("[list[$:/StoryList]]")[0] ?? "";
    const journalMode = wiki.getTiddlerText(JOURNAL_MODE_STATE_TITLE, "").trim() === "yes";
    const inboxCount = listInboxTitles(wiki).length;
    const remindersStore = parseReminderStore(wiki.getTiddlerText(REMINDERS_STORE_TITLE, ""));
    const remindersCount =
      countActiveReminders(Object.values(remindersStore.items), new Date()) +
      loadDeadlineWarnings(wiki, new Date()).length;
    return (
      <Sidebar
        activeTiddler={activeTiddler}
        inboxCount={inboxCount}
        remindersCount={remindersCount}
        reviewCount={loadDueCards().length}
        journalMode={journalMode}
        navigate={closingDrawer(this.navigate)}
        navigateOpenSolo={closingDrawer(this.navigateOpenSolo)}
        navigateHome={closingDrawer(this.navigateHome)}
        onOpenJournal={closingDrawer(this.openJournal)}
      />
    );
  }
}

class InspectorWidget extends ReactWidget {
  private closeDetails = (): void => $tw.wiki.deleteTiddler(DETAILS_TITLE);

  /** The base class ignores `$:/temp/` changes. */
  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (changedTiddlers[DETAILS_TITLE]) this._root?.render(this.renderReact());
    return super.refresh(changedTiddlers);
  }

  protected renderReact(): ReactElement {
    const wiki = $tw.wiki;
    const focusedTitle = wiki.filterTiddlers("[list[$:/StoryList]]")[0] ?? "";
    return (
      <Inspector
        focusedTitle={focusedTitle}
        detailsTitle={wiki.getTiddlerText(DETAILS_TITLE, "")}
        closeDetails={this.closeDetails}
        navigate={this.navigate}
      />
    );
  }
}

/** `<$tiddly-agent-dock/>`: the agent chat dock at the bottom right of the page. */
class AgentDockWidget extends ReactWidget {
  protected renderReact(): ReactElement {
    const api = $tw.tiddlyAi;
    if (!api) return <></>;
    const saveProvider = (provider: AiProvider) =>
      $tw.wiki.addTiddler(new $tw.Tiddler({ title: ORCHESTRATOR_PROVIDER_TITLE, text: provider }));
    return <AgentDock api={api} onOrchestratorProvider={saveProvider} store={getAgentStore(api)} />;
  }
}

/** `<$tiddly-agent-board/>`: tiddly-board, re-rendered as task cards change. */
class AgentBoardWidget extends ReactWidget {
  protected renderReact(): ReactElement {
    return <AgentBoard Tiddler={$tw.Tiddler} navigate={this.navigate} wiki={$tw.wiki} />;
  }
}

/** `<$tiddly-ai-actions tiddler=…/>`: the view-toolbar AI menu for one tiddler. */
class AiActionsWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const api = $tw.tiddlyAi;
    if (!api) return;
    const container = document.createElement("span");
    container.style.display = "inline-flex";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    const title = String(this.getAttribute("tiddler"));
    this.root = createRoot(container);
    this.root.render(
      <AiActionsMenu
        api={api}
        getFields={() => ({ ...($tw.wiki.getTiddler(title)?.fields ?? { title }) })}
        save={(updates) => {
          const current = $tw.wiki.getTiddler(title);
          $tw.wiki.addTiddler(new $tw.Tiddler(current ?? { title }, updates, { modified: new Date() }));
        }}
      />,
    );
  }

  refresh(): boolean {
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

// ─── Register ───────────────────────────────────────────────────────────────

if ($tw.browser) {
  exports["tiddly-header"] = HeaderWidget;
  exports["tiddly-river-header"] = RiverHeaderWidget;
  exports["tiddly-sidebar"] = SidebarWidget;
  exports["tiddly-inspector"] = InspectorWidget;
  exports["tiddly-journal-manager"] = JournalManagerWidget;
  exports["tiddly-ai-actions"] = AiActionsWidget;
  exports["tiddly-agent-board"] = AgentBoardWidget;
  exports["tiddly-agent-dock"] = AgentDockWidget;
  watchAgentBoard(installTiddlyAi($tw));
  // The declared $tw type covers the shell only; the full wiki has allTitles/getPluginInfo.
  installPluginTools(window, $tw as unknown as Parameters<typeof installPluginTools>[1]);
  installMarkdownConvert(window, $tw as unknown as Parameters<typeof installMarkdownConvert>[1]);
  void runPreview(window, $tw as unknown as Parameters<typeof runPreview>[1]);
}
function normalizeValue(value: string): string {
  return value.trim().toLowerCase();
}
