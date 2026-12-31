// TW5 React-driven widgets: <$tiddly-header/> and <$tiddly-sidebar/>
//
// module-type: widget — TW executes this in a CJS sandbox with `require` and `exports` in scope.
// React is bundled inline by esbuild; the TW Widget base class is resolved at runtime.

import { useEffect, useRef, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudCheck,
  CloudOff,
  CloudUpload,
  CodeXml,
  Ellipsis,
  FileText,
  Funnel,
  Gauge,
  Globe,
  Info,
  Link,
  List,
  Menu,
  Search,
  Settings,
  Trash2,
  Waypoints,
  Zap,
} from "lucide-react";

import { installCoreConfirm } from "./core-confirm";
import { installHistoryRename } from "./history-rename";
import { installTreeClone } from "./tree-clone";
import { installDraftMerge } from "./draft-merge";
import { installOrgTitle } from "./org-title";
import { installOrgPlainText, OrgOffNotice } from "../plugins/components/org-off-notice";
import { listenForDrawerSwipe } from "./drawer-swipe";
import { fitHeaderEnd } from "./header-fit";
import { installNoteLinks } from "./note-links";
import { installNoteMenu } from "./note-menu";
import { installNoteView } from "./note-view";
import { installNoteWindow } from "./note-window";
import { runPreview } from "./plugin-preview";
import { Anchor, HostWidget, Wikitext } from "../plugins/components/anchor";
import { NewMenu } from "../plugins/components/new-menu";
import { installConfirmDialog } from "../plugins/components/confirm-dialog";
import { installConflictNotice } from "../plugins/components/conflict-notice";
import { installNotice } from "../plugins/components/notice";
import { choseToStay, installLeaveWiki, type LeaveWiki } from "./leave-wiki";
import { installMarkdownConvert } from "./markdown-convert";
import { installTagIndex } from "./tag-index";
import { installPluginTools } from "./plugin-tools";
import { DASHBOARD_TAG, HOME_TITLE, HOME_VIEW_TITLE } from "./shell-home";
import {
  applyThemeMode,
  applyThemeModeClass,
  readDarkModePreference,
  subscribeSystemDarkMode,
  THEME_MODE_STORAGE_KEY,
} from "../theme-mode";
import { siteTitleBrandMark } from "../site-title-mark";
import { COLOR_SCHEME_TITLE } from "../../themes/contract";
import {
  ARCHIVE_LABEL,
  INBOX_LABEL,
  INBOX_VIEW_TITLE,
  parseStore,
  TRASH_STORE_TITLE,
  TRASH_VIEW_TITLE,
} from "../plugins/tiddly-trash/trash-core";
import { ALL_VIEW_TITLE } from "../plugins/tiddly-all/all-core";
import { CALENDAR_VIEW_TITLE } from "../plugins/tiddly-calendar/calendar-core";
import { ZETTELKASTEN_VIEW_TITLE } from "../plugins/tiddly-zettelkasten/zettel-core";
import { GRAPH_VIEW_TITLE } from "../plugins/tiddly-graph/shared";
import { savedCardsOf } from "../plugins/lib/tree-family";
import { TREE_ROOT_TAG } from "../plugins/tiddly-tree/tree-core";
import {
  countActiveReminders,
  parseStore as parseReminderStore,
  REMINDERS_STORE_TITLE,
  REMINDERS_VIEW_TITLE,
} from "../plugins/tiddly-reminders/reminders-core";
import { loadDeadlineWarnings } from "../plugins/tiddly-org/agenda-wiki";
import { SRS_REVIEW_VIEW_TITLE } from "../plugins/tiddly-srs/srs-core";
import { loadDueCards } from "../plugins/tiddly-srs/wiki-cards";
import { WORKFLOWS_VIEW_TITLE } from "../plugins/tiddly-workflows/shared";
import { BROWSER_PANE_TITLE, openBrowser } from "../plugins/tiddly-browser/browser-state";
import { WORKSHOP_VIEW_TITLE } from "../plugins/tiddly-workshop/shared";
import { GraphInspector } from "../plugins/tiddly-graph/graph";
import { AiActionsMenu } from "../plugins/tiddly-ai/actions-menu";
import { AgentDock, DesktopOnlyDock, PLUGIN_INSTRUCTIONS, WIKI_SYSTEM_PROMPT } from "../plugins/tiddly-ai/agent-dock";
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
import { JOURNAL_VIEW_TITLE } from "../plugins/tiddly-journal/journal-core";
import { listInboxTitles } from "../plugins/tiddly-inbox/inbox-core";
import { buildTagTree, parseTwList, type TagTreeNode } from "../plugins/shared-tags";
import { NAME_NOTE_TITLE } from "../plugins/shared-utils";
import { RenameWikiDialog } from "./rename-wiki";
import { Badge } from "../plugins/components/ui/badge";
import { Button } from "../plugins/components/ui/button";
import { Card, CardContent, CardHeader } from "../plugins/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../plugins/components/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "../plugins/components/ui/popover";
import { canPublish, openPublish, PUBLISH_LABEL } from "../plugins/lib/publish-entry";
import { Tabs, TabsTrigger } from "../plugins/components/ui/tabs";
import { useIsCompact, useIsMobile } from "../plugins/hooks/use-mobile";
import { confirmInWiki } from "../plugins/lib/confirm";
import { onShellMessage } from "../plugins/lib/messages";
import { currentNote } from "../plugins/lib/note-view";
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
import { openDetailsPanel } from "./details-panel";
import { DetailsPanelFrame } from "./details-panel-frame";
import { useResizableWidth } from "../plugins/hooks/use-resizable-width";
import { focusNoteText } from "../plugins/lib/focus-note";
import {
  createNote,
  listNoteTypes,
  NEW_NOTE_EVENT,
  type NewNoteDetail,
  type NoteType,
  type NoteTypeTw,
} from "../plugins/lib/note-types";
import { registerPaletteCommands } from "../plugins/tiddly-cmdk/commands";
import { DetailsPanelToggle, EdgeTab } from "./details-panel-toggle";
import { formatInspectorTimestamp } from "./inspector-timestamp";
import type { TwRequire } from "../plugins/lib/tw-widget";
import { searchableText } from "../plugins/tiddly-excalidraw/excalidraw-core";
import { orgBacklinkSnippet } from "../plugins/lib/snippet";
import { collectDrawingSvgs, loadSceneRenderer } from "../plugins/tiddly-excalidraw/export-svgs";

const NAVIGATE_OPEN_SOLO_MESSAGE = "tiddly:navigate-open-solo";
const NAVIGATE_OPEN_SOLO_EVENT = "tiddly-shell:navigate-open-solo";
/** Opens or closes the sidebar drawer on a phone or tablet. The header and the sidebar are separate React roots. */
const SIDEBAR_DRAWER_EVENT = "tiddly-shell:sidebar-drawer";
/** Holds the tiddler that Details was chosen for. `$:/temp/` tiddlers are never saved. */
const DETAILS_TITLE = "$:/temp/tiddly-shell/details";

declare const $tw: {
  browser: boolean;
  Wiki: { parsers: Record<string, unknown> };
  tiddlyAi?: TiddlyAiApi;
  Tiddler: new (...parts: unknown[]) => { fields: Record<string, unknown> };
  utils: {
    formatDateString(date: Date, template: string): string;
  };
  hooks?: { addHook(name: "th-page-refreshed", callback: () => void): void };
  popup?: { popups: unknown[]; cancel(level: number): void };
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
    getTiddler(
      title: string,
    ):
      | { fields: Record<string, unknown>; getFieldStrings(options: { exclude: string[] }): Record<string, string> }
      | undefined;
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
  [WORKFLOWS_VIEW_TITLE]: "Workflows",
  [BOARD_VIEW_TITLE]: "Board",
  [JOURNAL_VIEW_TITLE]: "Journal",
  [ARCHIVE_LABEL]: "Archive",
};

/** First-party views and user plugin pages show their `caption`, never the raw system title. */
function crumbLabel(title: string): string {
  const editing = $tw.wiki.getTiddler(title)?.fields["draft.title"];
  if (typeof editing === "string" && editing) return editing;
  const captioned = /^\$:\/plugins\/(tiddly-|user\/[^/]+\/page$)/.test(title);
  const caption = captioned ? $tw.wiki.getTiddler(title)?.fields?.caption : undefined;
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
  createFromType: (type: NoteType) => boolean;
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

/**
 * Loads the wiki anew, after a change of the folder under it. The syncer stays off and the promise
 * never settles, so that no note of this page goes into the new folder if the reload does not happen.
 */
function reloadPage(): Promise<never> {
  const { syncadaptor } = $tw.syncer as { syncadaptor: { hasStatus: boolean } };
  syncadaptor.hasStatus = false;
  ($tw as unknown as { reloadWiki: () => void }).reloadWiki();
  return new Promise(() => {});
}

let leaveWiki: LeaveWiki = (change) => change();

const SYNC_ICONS = { synced: CloudCheck, syncing: CloudUpload, stopped: CloudOff };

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
  createFromType,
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
  /** Web only: where this wiki is kept, with the action that saves it or the sync status. The parent shell sends it (SaveToAccount). */
  const [saveState, setSaveState] = useState<{
    status: string;
    action?: string;
    icon?: keyof typeof SYNC_ICONS;
  } | null>(null);
  /** Web only: the wikis of this browser and of the account, from the parent shell (BrowserWikisHost). */
  const [browserWikis, setBrowserWikis] = useState<{
    activeId: string;
    wikis: { id: string; name: string; account?: boolean }[];
  } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportMode, setExportMode] = useState<"static" | "singleHtml">("singleHtml");
  const [exportTheme, setExportTheme] = useState<"tiddly-theme" | "vanilla">("tiddly-theme");
  const [mainRootPath, setMainRootPath] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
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
  const endRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useIsMobile();
  const isCompact = useIsCompact();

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
    return onShellMessage((data) => {
      if (data.type === "tiddly:open-export-modal") {
        setSelectedSubwikiIds(new Set(subwikis.map((entry) => entry.id)));
        setExportMode("singleHtml");
        setExportTheme("tiddly-theme");
        setExportOpen(true);
        return;
      }
      if (data.type === "tiddly:export-complete-toast") {
        setToast({
          message: String(data.message ?? "Export complete"),
          outputDir: String(data.outputDir ?? ""),
        });
        return;
      }
      if (data.type === NAVIGATE_OPEN_SOLO_MESSAGE) {
        const title = typeof data.title === "string" ? data.title : "";
        if (!title) return;
        window.dispatchEvent(new CustomEvent(NAVIGATE_OPEN_SOLO_EVENT, { detail: { title } }));
        return;
      }
      if (
        data.type === "tiddly:tiddlers-imported" ||
        data.type === "tiddly:window-focused" ||
        data.type === "tiddly:files-changed"
      ) {
        // Nudge the syncer to pick up drag-and-drop imported tiddlers, or files
        // changed on disk or while the window was in the background, immediately
        // instead of waiting for its next poll interval.
        $tw.syncer?.syncFromServer?.();
      }
    });
  }, [subwikis]);

  useEffect(() => {
    const stop = onShellMessage((data) => {
      if (data.type === "tiddly:save-state") setSaveState((data.state as typeof saveState) ?? null);
      if (data.type === "tiddly:theme-mode") setIsDarkMode(data.isDark === true);
      if (data.type === "tiddly:wiki-list") setBrowserWikis(data as unknown as typeof browserWikis);
    });
    window.parent.postMessage({ type: "tiddly:request-save-state" }, "*");
    window.parent.postMessage({ type: "tiddly:request-wikis" }, "*");
    return stop;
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

  // Plugins can add any number of buttons here.
  useEffect(() => (endRef.current ? fitHeaderEnd(endRef.current) : undefined), [isMobile, saveState]);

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

  const showError = (error: unknown) => {
    if (!choseToStay(error)) setToast({ message: errorMessage(error), outputDir: "" });
  };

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
  /** The folder keeps its name. */
  const rename = async (name: string) => {
    if (activeSubwiki) {
      const renamed = await window.__TW_TAURI_BRIDGE__!.subwiki_rename(activeSubwiki.id, name);
      setSubwikis((list) => list.map((entry) => (entry.id === renamed.id ? { ...entry, name: renamed.name } : entry)));
    } else {
      $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler("$:/SiteTitle"), { title: "$:/SiteTitle", text: name }));
    }
    // The account keeps a name of its own for a synced wiki.
    window.parent.postMessage({ type: "tiddly:wiki-renamed", name }, "*");
  };
  const heading = activeSubwiki ? activeSubwiki?.name : siteTitle;
  const brandMark = siteTitleBrandMark(siteTitle);
  // theme-startup writes the active theme's color schemes; a single scheme hides the toggle.
  const colorScheme = $tw.wiki.getTiddlerText(COLOR_SCHEME_TITLE, "both");
  const canToggleColorScheme = colorScheme === "both";
  const effectiveDarkMode = canToggleColorScheme ? isDarkMode : colorScheme === "dark";
  const nextIsDarkMode = !isDarkMode;
  const SyncIcon = saveState?.icon && SYNC_ICONS[saveState.icon];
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

  const themeLabel = nextIsDarkMode ? "Switch to dark" : "Switch to light";
  const toggleColorScheme = () => {
    localStorage.setItem(THEME_MODE_STORAGE_KEY, String(!nextIsDarkMode));
    applyThemeModeClass(nextIsDarkMode);
    setIsDarkMode(nextIsDarkMode);
  };

  // The pages and the theme switch in the command palette.
  useEffect(() => {
    const page = (label: string, view: string) => ({
      id: `tiddly-go:${label}`,
      label,
      scope: "goto" as const,
      searchOnly: true,
      disabled: !hasView(view),
      run: () => navigateOpenSolo(view),
    });
    registerPaletteCommands($tw as unknown as Record<string, unknown>, [
      {
        id: "tiddly-color-scheme",
        label: themeLabel,
        scope: "app",
        searchOnly: true,
        disabled: !canToggleColorScheme,
        run: toggleColorScheme,
      },
      page("Home", HOME_VIEW_TITLE),
      page("All", ALL_VIEW_TITLE),
      page("Inbox", INBOX_VIEW_TITLE),
      page("Journal", JOURNAL_VIEW_TITLE),
      page("Calendar", CALENDAR_VIEW_TITLE),
      page("Zettelkasten", ZETTELKASTEN_VIEW_TITLE),
      page("Graph", GRAPH_VIEW_TITLE),
      page("Trash", TRASH_VIEW_TITLE),
      {
        id: "tiddly-go:Settings",
        label: "Settings",
        scope: "goto",
        searchOnly: true,
        run: () => window.parent.postMessage({ type: "tiddly:open-settings" }, "*"),
      },
    ]);
  });

  useEffect(() => {
    if (!$tw.browser) return;
    return subscribeSystemDarkMode(setIsDarkMode);
  }, []);

  return (
    <header className="tb [-webkit-app-region:drag]">
      {isCompact && (
        <Button
          variant="ghost"
          size="icon"
          className="-ml-2 [-webkit-app-region:no-drag]"
          type="button"
          aria-label="Open sidebar"
          title="Open sidebar"
          onClick={() => setSidebarDrawerOpen(true)}
        >
          <Menu aria-hidden />
        </Button>
      )}
      <div className="tb-brand [-webkit-app-region:no-drag]" ref={menuRootRef}>
        <div className="tb-mark">{brandMark}</div>
        <div className="river-menu-wrap">
          <button
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="tb-title inline-flex items-center gap-1"
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="truncate">{heading || "TiddlyWiki"}</span>
            <ChevronDown
              aria-hidden
              className={cn(
                "tb-title-chevron transition-transform duration-200 motion-reduce:transition-none",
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
                  leaveWiki(() => switchToMainWiki().then(reloadPage)).catch(showError);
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
                    leaveWiki(() => switchToSubwiki(entry.id).then(reloadPage)).catch(showError);
                  }}
                >
                  {entry?.name}
                </button>
              ))}
              {wikis.slice(openIndex + 1).map(browserWikiItem)}
              <div className="river-menu-separator" role="separator" />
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
              <button
                className="river-menu-item"
                type="button"
                onClick={() => {
                  // This item goes away with the menu, so the focus returns to the menu button.
                  menuRootRef.current?.querySelector("button")?.focus();
                  setMenuOpen(false);
                  setRenameOpen(true);
                }}
              >
                Rename wiki…
              </button>
              {openIndex >= 0 && !wikis[openIndex].account && (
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
              {canPublish() && (
                <button
                  className="river-menu-item"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    openPublish();
                  }}
                >
                  {PUBLISH_LABEL}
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
                    // This item goes away with the menu, so the focus returns to the menu button.
                    menuRootRef.current?.querySelector("button")?.focus();
                    setMenuOpen(false);
                    deleteActiveSubwiki().catch(showError);
                  }}
                >
                  Delete subwiki…
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="tb-divider" />
      <nav className="tb-crumb" aria-label="Breadcrumb">
        {currentTiddler && (
          <>
            <strong className="cursor-default truncate whitespace-nowrap [-webkit-app-region:no-drag]">
              {crumbLabel(currentTiddler)}
            </strong>
          </>
        )}
      </nav>
      <div className="tb-spacer" />
      {$tw.wiki.isShadowTiddler("$:/plugins/tiddly-cmdk/cmdk.js") && (
        <button
          className="tb-search [-webkit-app-region:no-drag]"
          onClick={openCmdk}
          type="button"
          aria-label="Open command menu"
          data-tiddly-part="header:search"
        >
          <Search aria-hidden className="tb-search-ico" />
          <span>Search, jump, or run a command…</span>
          <span className="kbd">⌘K</span>
        </button>
      )}
      <div className="tb-end" ref={endRef}>
        {saveState?.action && (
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
        <Anchor name="header-actions" className="tb-anchor [-webkit-app-region:no-drag]" />
        <NewMenu listTypes={() => listNoteTypes($tw.wiki)} onCreate={createFromType} />
        {(SyncIcon || hasView(GRAPH_VIEW_TITLE)) && (
          <div
            className="tb-seg [-webkit-app-region:no-drag]"
            role="group"
            aria-label="Header controls"
            data-tiddly-part="header:controls"
          >
            {saveState && SyncIcon && (
              <button
                className="tb-icon"
                type="button"
                aria-label={`Sync: ${saveState.status}`}
                title={`Sync: ${saveState.status}`}
                onClick={() => window.parent.postMessage({ type: "tiddly:open-sync" }, "*")}
              >
                <SyncIcon aria-hidden />
                <span>{saveState.status}</span>
              </button>
            )}
            {hasView(GRAPH_VIEW_TITLE) && (
              <button
                className="tb-icon"
                type="button"
                aria-label="Graph view"
                title="Graph"
                onClick={() => navigateOpenSolo(GRAPH_VIEW_TITLE)}
              >
                <GraphIcon />
                <span>Graph</span>
              </button>
            )}
          </div>
        )}
      </div>
      <RenameWikiDialog open={renameOpen} name={heading} onOpenChange={setRenameOpen} onRename={rename} />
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
                  const add = bridge.subwiki_add;
                  void leaveWiki(() => add(createName.trim(), createPath.trim()))
                    .then(() => {
                      setCreateOpen(false);
                      void reloadPage();
                    })
                    .catch((error) => {
                      if (!choseToStay(error)) setCreateError(errorMessage(error));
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
                  const configure = bridge.subwiki_configure;
                  void leaveWiki(() => configure(configureId, configureName.trim(), configurePath.trim()))
                    .then(() => {
                      setConfigureOpen(false);
                      void reloadPage();
                    })
                    .catch((error) => {
                      if (!choseToStay(error)) setConfigureError(errorMessage(error));
                    })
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
            {toast.outputDir && (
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
            )}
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
    <div className={cn("river-hd sticky top-0 z-[3] mx-auto w-full border-b border-border bg-background px-5 py-2.5")}>
      <span className="river-meta mono">
        {openCount} open · {workspaceCount} in workspace
      </span>
      <div className="river-actions" ref={menuRootRef}>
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
                  Status <ChevronRight aria-hidden className="river-menu-arrow" />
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
                  Author <ChevronRight aria-hidden className="river-menu-arrow" />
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
              <div className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">Sort open notes</div>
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
  navigate: (title: string) => void;
  /** Replace the story river with this tiddler only (close all others). */
  navigateOpenSolo: (title: string) => void;
  navigateHome: () => void;
}

interface InspectorPanelProps {
  focusedTitle: string;
  navigate: (title: string) => void;
  className?: string;
}

interface InspectorProps extends Omit<InspectorPanelProps, "className"> {
  /** The tiddler that Details was chosen for, or "". */
  detailsTitle: string;
  /** How many times Details was chosen: each time opens the panel on its first tab. */
  detailsRequest: number;
  closeDetails: () => void;
}

type InspectorTab = "info" | "links";

interface SidebarGroupToggleProps {
  label: string;
  open: boolean;
  onToggle: () => void;
}

function SidebarGroupToggle({ label, open, onToggle }: SidebarGroupToggleProps): ReactElement {
  return (
    <button
      type="button"
      aria-expanded={open}
      className="flex items-center h-6 max-md:pointer-coarse:h-[44px] w-full gap-1.5 pl-2 pr-2.5 text-[10.5px] font-semibold tracking-[0.06em] uppercase text-muted-foreground/75 select-none cursor-pointer bg-transparent border-0 text-left"
      onClick={onToggle}
    >
      <span
        className={cn(
          "grid size-(--icon-size) shrink-0 place-items-center transition-transform duration-150",
          !open && "-rotate-90",
        )}
      >
        <ChevronIcon />
      </span>
      {label}
    </button>
  );
}

/** TiddlyWiki's own sidebar tabs (Open, Recent, Tools, More), and those that plugins add to them. */
function CoreTabsGroup(): ReactElement {
  const [open, setOpen] = useState(false);
  // A link in the tabs opens a note, so on a phone it also closes the drawer.
  const closeDrawerOnLink = (event: { target: EventTarget }) => {
    if ((event.target as Element).closest("a")) setSidebarDrawerOpen(false);
  };
  return (
    <div className="tiddly-core-tabs flex flex-col mb-1" data-tiddly-part="sidebar:tiddlywiki">
      <SidebarGroupToggle label="TiddlyWiki" open={open} onToggle={() => setOpen(!open)} />
      {open && (
        // The links inside take the keyboard themselves; this only listens for their clicks.
        <div role="presentation" onClick={closeDrawerOnLink}>
          <Wikitext label="sidebar tabs" text="{{$:/core/ui/SideBarSegments/tabs}}" />
        </div>
      )}
    </div>
  );
}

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
        className="relative flex items-center h-[26px] max-md:pointer-coarse:h-[44px] gap-1.5 pr-2.5 text-[12.5px] text-foreground/75 cursor-pointer select-none hover:bg-foreground/[0.04]"
        style={{ paddingLeft: `${0.5 + depth * 0.75}rem` }}
        onClick={() => navigate(node.path)}
      >
        {hasChildren ? (
          <button
            type="button"
            className={cn(
              "relative inline-grid size-(--icon-size) shrink-0 place-items-center bg-transparent border-0 p-0 transition-transform duration-150 text-muted-foreground/75 max-md:pointer-coarse:before:absolute max-md:pointer-coarse:before:-inset-[14px]",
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
          <span className="inline-block size-(--icon-size) shrink-0" />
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
      <SidebarGroupToggle label="Tags" open={open} onToggle={() => setOpen(!open)} />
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

/** The agents' board needs both plugins. A copy saved in the wiki does not count, so this asks for shadows. */
/** False when the tiddly-ai plugin is off: its tiddlers are not loaded, but this bundle still is. */
const hasAgents = (): boolean => $tw.wiki.isShadowTiddler(BOARD_VIEW_TITLE);

/** False on tiddly.app, where no agent can run. */
const hasAgentHost = (): boolean =>
  (window as Window & { __TW_TAURI_BRIDGE__?: { has_ai?: boolean } }).__TW_TAURI_BRIDGE__?.has_ai !== false;

const hasAgentBoard = (): boolean => hasAgents() && $tw.wiki.isShadowTiddler("$:/plugins/tiddly-board/board.js");

const setSidebarDrawerOpen = (open: boolean): void => {
  window.dispatchEvent(new CustomEvent(SIDEBAR_DRAWER_EVENT, { detail: open }));
};

/** Wraps a sidebar action so that it also closes the drawer. */
const closingDrawer =
  <Args extends unknown[]>(action: (...args: Args) => void) =>
  (...args: Args): void => {
    setSidebarDrawerOpen(false);
    action(...args);
  };

function SidebarDrawerListener(): null {
  const { isMobile, setOpenMobile } = useSidebar();
  // Else unfolding with the drawer open would bring it back on the next fold.
  useEffect(() => {
    if (!isMobile) setOpenMobile(false);
    else return listenForDrawerSwipe(setOpenMobile);
  }, [isMobile, setOpenMobile]);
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
  navigate,
  navigateOpenSolo,
  navigateHome,
}: SidebarProps): ReactElement {
  const isCompact = useIsCompact();
  const wiki = $tw.wiki;
  const trashed = trashedTitleSet(wiki);
  const showsReminders = hasView(REMINDERS_VIEW_TITLE) && remindersCount > 0;
  const { width, isInitial, handle } = useResizableWidth({
    label: "Resize sidebar",
    storageKey: "tiddly-sidebar-width",
    initial: 216,
    min: 160,
    max: 400,
    edge: "right",
  });

  const userTiddlers = wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .filter((t) => !trashed.has(t));
  const dashboards = hasView(HOME_VIEW_TITLE)
    ? userTiddlers.filter((title) => parseTwList(wiki.getTiddler(title)?.fields?.tags).includes(DASHBOARD_TAG))
    : [];

  return (
    <SidebarProvider
      className={cn("relative shrink-0", isCompact ? "w-0" : "w-(--sidebar-width)")}
      style={isCompact || isInitial ? undefined : ({ "--sidebar-width": `${width}px` } as React.CSSProperties)}
    >
      <SidebarDrawerListener />
      <ShadcnSidebar collapsible={isCompact ? "offcanvas" : "none"} className="border-r border-sidebar-border">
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
            {dashboards.map((title) => (
              <SidebarMenuItem key={title} data-tiddly-part="sidebar:dashboard">
                <SidebarMenuButton isActive={activeTiddler === title} onClick={() => navigateOpenSolo(title)}>
                  <DashboardIcon />
                  <span>{title}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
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
            {hasView(REMINDERS_VIEW_TITLE) && !hasView(CALENDAR_VIEW_TITLE) && (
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
                <SidebarMenuButton
                  isActive={activeTiddler === JOURNAL_VIEW_TITLE}
                  onClick={() => navigateOpenSolo(JOURNAL_VIEW_TITLE)}
                >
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
                  title={showsReminders ? `${remindersCount} due` : undefined}
                  onClick={() => navigateOpenSolo(CALENDAR_VIEW_TITLE)}
                >
                  <CalendarIcon />
                  <span>Calendar</span>
                </SidebarMenuButton>
                {showsReminders && <SidebarMenuBadge>{remindersCount}</SidebarMenuBadge>}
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
            {hasView(WORKSHOP_VIEW_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:workshop">
                <SidebarMenuButton
                  isActive={activeTiddler === WORKSHOP_VIEW_TITLE}
                  aria-label="Workshop view"
                  onClick={() => navigateOpenSolo(WORKSHOP_VIEW_TITLE)}
                >
                  <WorkshopIcon />
                  <span>Workshop</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {hasView(BROWSER_PANE_TITLE) && (
              <SidebarMenuItem data-tiddly-part="sidebar:browser">
                <SidebarMenuButton aria-label="Web browser" onClick={closingDrawer(() => openBrowser())}>
                  <GlobeIcon />
                  <span>Web browser</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            <Anchor name="sidebar-nav" as="li" />
          </SidebarMenu>
          <SidebarSeparator />
          <TagsGroup userTiddlers={userTiddlers} navigate={navigate} />
          <CoreTabsGroup />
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
      {!isCompact && handle}
    </SidebarProvider>
  );
}

function isEligibleFocusedTiddler(wiki: typeof $tw.wiki, title: string): boolean {
  if (!title || title.startsWith("$:/")) return false;
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return false;
  return !tiddler.fields["draft.of"];
}

/** The tiddler to show details for: a draft stands for the note it edits. "" on plugin pages and with nothing open. */
function inspectedTitle(wiki: typeof $tw.wiki, title: string): string {
  if (title === GRAPH_VIEW_TITLE) return title;
  const draftOf = wiki.getTiddler(title)?.fields["draft.of"];
  const note = typeof draftOf === "string" ? draftOf : title;
  if (isEligibleFocusedTiddler(wiki, note)) return note;
  // Until it is saved, a new note has only its draft.
  return note !== title && !note.startsWith("$:/") ? title : "";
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
      const focused = currentNote($tw.wiki);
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
  // A note window sees the same cards and has no dock: it would run each one again, and
  // save its own older chat over the main window's.
  if ((window.parent as Window).__TIDDLY_NOTE__ !== undefined) return;
  // No wiki when the bundle is evaluated outside a booted TiddlyWiki (e.g. the bundler test).
  $tw.wiki?.addEventListener("change", (changes) => {
    // On the web a run fails, and sync would carry the failed card to the desktop.
    if (!hasAgents() || !hasAgentHost()) return;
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
      if (!hasAgents() || !hasAgentHost() || !readTasks($tw.wiki).some((task) => task.status === "running")) return;
      getAgentStore(api);
      coordinator?.renew();
      coordinator?.tick();
    }, LEASE_MS / 5);
  }
};

/** The right-hand pane on desktop; a sheet from the bottom on a phone, and from the right on a tablet. */
function Inspector({
  focusedTitle,
  detailsTitle,
  detailsRequest,
  closeDetails,
  navigate,
}: InspectorProps): ReactElement | null {
  const isMobile = useIsMobile();
  const isSheet = useIsCompact();
  const title = inspectedTitle($tw.wiki, detailsTitle || focusedTitle);
  useEffect(() => {
    if (!isSheet && detailsRequest) openDetailsPanel();
  }, [detailsRequest]);
  // The panel follows the story again once another note is on top or the window changes its layout.
  useEffect(() => closeDetails, [focusedTitle, isSheet, closeDetails]);
  if (!isSheet)
    return title ? (
      <>
        <DetailsPanelFrame>
          <InspectorPanel key={detailsRequest} focusedTitle={title} navigate={navigate} className="border-l" />
        </DetailsPanelFrame>
        <DetailsPanelToggle />
      </>
    ) : null;
  return (
    <Sheet open={detailsTitle !== "" && title !== ""} onOpenChange={(open) => !open && closeDetails()}>
      {!isMobile && title && (
        <EdgeTab
          aria-label="Show details"
          title="Show details"
          onClick={() => $tw.wiki.addTiddler({ title: DETAILS_TITLE, text: focusedTitle })}
        >
          <ChevronLeft aria-hidden />
        </EdgeTab>
      )}
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn("gap-0", isMobile ? "max-h-[75vh] rounded-t-xl" : "[&_aside]:w-full [&_aside]:border-l-0")}
      >
        <SheetHeader>
          <SheetTitle>Details</SheetTitle>
          <SheetDescription className="sr-only">Properties, tags and backlinks of this tiddler.</SheetDescription>
        </SheetHeader>
        <InspectorPanel
          focusedTitle={title}
          navigate={(target) => {
            closeDetails();
            navigate(target);
          }}
          className="min-h-0 flex-1"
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
  const fields = wiki.getTiddler(focusedTitle)?.fields ?? {};
  const name = String(fields["draft.title"] ?? focusedTitle);
  const rawText = String(fields.text ?? "");
  const rawFields = wiki.getTiddler(focusedTitle)?.getFieldStrings({ exclude: ["text"] }) ?? {};

  const tagsField = fields.tags;
  const tags = parseTwList(tagsField).filter((tag) => tag && !tag.startsWith("$:/"));
  // The text of a tree is in its cards.
  const cards = parseTwList(tagsField).includes(TREE_ROOT_TAG) ? savedCardsOf(wiki, focusedTitle) : [];
  const wordCount = getWordCount([rawText, ...cards.map((card) => wiki.getTiddlerText(card, ""))].join("\n"));
  const createdTimestamp = formatInspectorTimestamp(fields.created);
  const modifiedTimestamp = formatInspectorTimestamp(fields.modified);

  const backlinkTitles = wiki
    .getTiddlerBacklinks(focusedTitle)
    .filter((title) => isEligibleFocusedTiddler(wiki, title))
    .sort((a, b) => a.localeCompare(b));

  return (
    <aside className={cn("flex flex-col overflow-hidden border-border bg-background", className)}>
      <Tabs className="insp-tabs">
        <TabsTrigger active={tab === "info"} className="insp-tab" onClick={() => setTab("info")}>
          <InfoIcon /> Info
        </TabsTrigger>
        <TabsTrigger active={tab === "links"} className="insp-tab" onClick={() => setTab("links")}>
          <LinkIcon /> Backlinks <Badge className="ct">{backlinkTitles.length}</Badge>
        </TabsTrigger>
      </Tabs>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "info" && (
          <>
            <Card className="insp-sect">
              <CardHeader className="insp-sect-hd">Properties</CardHeader>
              <CardContent>
                <div className="insp-row">
                  <span className="k">Title</span>
                  <span className="v">{name}</span>
                </div>
                <div className="insp-row">
                  <span className="k">Path</span>
                  <span className="v mono">{name}</span>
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
            <Collapsible asChild>
              <Card className="insp-sect">
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" className="insp-sect-hd insp-raw">
                    Raw <ChevronIcon />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <CardContent>
                    {Object.entries(rawFields).map(([field, value]) => (
                      <div key={field} className="insp-row">
                        <span className="k mono">{field}</span>
                        <span className="v mono">{value}</span>
                      </div>
                    ))}
                  </CardContent>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          </>
        )}

        {tab === "links" && (
          <Card className="insp-sect">
            <CardHeader className="insp-sect-hd">{backlinkTitles.length} references</CardHeader>
            <CardContent>
              {backlinkTitles.length === 0 ? (
                <div className="text-[11.5px] leading-[1.5] text-muted-foreground">No backlinks yet.</div>
              ) : (
                backlinkTitles.map((title) => {
                  // A drawing is quoted by its words, not by its scene JSON.
                  const source = wiki.getTiddler(title)?.fields ?? {};
                  const sourceText = searchableText(source);
                  const snippet = source.type === "text/x-org" ? orgBacklinkSnippet : buildBacklinkSnippet;
                  return (
                    <div key={title} className="bl-item" onClick={() => navigate(title)}>
                      <div className="bl-item-title">
                        <span className="ico">
                          <DocIcon />
                        </span>{" "}
                        {title}
                      </div>
                      <div className="bl-item-ctx">{snippet(sourceText, focusedTitle)}</div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </aside>
  );
}

function DocIcon() {
  return <FileText aria-hidden className="text-muted-foreground" />;
}

function DashboardIcon() {
  return <Gauge aria-hidden className="text-muted-foreground" />;
}

function GraphIcon() {
  return <Waypoints aria-hidden className="text-muted-foreground" />;
}

function ChevronIcon() {
  return <ChevronDown aria-hidden />;
}

function CalendarIcon() {
  return <Calendar aria-hidden className="text-muted-foreground" />;
}

function TrashIcon() {
  return <Trash2 aria-hidden className="text-muted-foreground" />;
}

function WorkshopIcon() {
  return <CodeXml aria-hidden className="text-muted-foreground" />;
}

function GlobeIcon() {
  return <Globe aria-hidden className="text-muted-foreground" />;
}

function WorkflowIcon() {
  return <Zap aria-hidden className="text-muted-foreground" />;
}

function SettingsIcon() {
  return <Settings aria-hidden className="text-muted-foreground" />;
}

function InfoIcon() {
  return <Info aria-hidden />;
}

function LinkIcon() {
  return <Link aria-hidden />;
}

function ListIcon() {
  return <List aria-hidden />;
}

function FilterIcon() {
  return <Funnel aria-hidden />;
}

function MoreIcon() {
  return <Ellipsis aria-hidden />;
}

const RIVER_FILTER_MODE_TITLE = "$:/state/tiddly-ui/river/filter";
const RIVER_SORT_MODE_TITLE = "$:/state/tiddly-ui/river/sort";
const RIVER_HIDDEN_TITLE = "$:/state/tiddly-ui/river/filter-hidden";
const RIVER_STORY_TITLE = "$:/StoryList";
const HISTORY_TITLE = "$:/HistoryList";
const GRAPH_LOCKED_BODY_CLASS = "tiddly-graph-locked";
const GRAPH_LOCK_STATE_TITLE = "$:/state/tiddly-ui/graph/locked";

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

  /** Links from plugins (see {@link Anchor}) navigate through here. Like the shell's own links,
   *  they close the phone's sidebar drawer and replace the graph. */
  dispatchEvent(event: Record<string, unknown>): boolean {
    if (event.type === "tm-navigate" && event.widget && event.navigateTo) {
      setSidebarDrawerOpen(false);
      this.leaveGraph();
    }
    return super.dispatchEvent(event);
  }

  /** The graph page allows no other tiddler beside it, so leave it before opening one. */
  protected leaveGraph(): void {
    if (!storyContainsGraph(getStoryTitles($tw.wiki))) return;
    writeStringState(GRAPH_LOCK_STATE_TITLE, "");
    this.dispatchEvent({ type: "tm-close-tiddler", param: GRAPH_VIEW_TITLE, tiddlerTitle: GRAPH_VIEW_TITLE });
  }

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
    // Ids are per root. Without a prefix, a dialog in another root can take its name from this one.
    const root = createRoot(container, { identifierPrefix: "shell" });
    this._root = {
      render: (tree) => root.render(<HostWidget.Provider value={this}>{tree}</HostWidget.Provider>),
      unmount: () => root.unmount(),
    };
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
  private hasListeners = false;

  private onNavigateOpenSolo = (event: Event): void => {
    const detail = (event as CustomEvent<{ title?: unknown }>).detail;
    const title = typeof detail?.title === "string" ? detail.title : "";
    if (!title) return;
    this.navigateOpenSolo(title);
  };

  /** The command palette asks for a new note by its kind. */
  private onNewNote = (event: Event): void => {
    const { detail } = event as CustomEvent<NewNoteDetail>;
    const { id, title } = typeof detail === "string" ? { id: detail, title: "" } : detail;
    const type = listNoteTypes($tw.wiki).find((entry) => entry.id === id);
    // A note that already has its name is ready for its text.
    if (type) this.createFromType(title ? { ...type, focus: "text" } : type, title);
  };

  private ensureListeners = (): void => {
    if (this.hasListeners) return;
    window.addEventListener(NAVIGATE_OPEN_SOLO_EVENT, this.onNavigateOpenSolo as EventListener);
    window.addEventListener(NEW_NOTE_EVENT, this.onNewNote);
    this.hasListeners = true;
  };

  execute(): void {
    this.ensureListeners();
    super.execute();
  }

  onDestroy(): void {
    if (this.hasListeners) {
      window.removeEventListener(NAVIGATE_OPEN_SOLO_EVENT, this.onNavigateOpenSolo as EventListener);
      window.removeEventListener(NEW_NOTE_EVENT, this.onNewNote);
      this.hasListeners = false;
    }
    super.onDestroy();
  }

  /** Creates a note of this kind and opens it. Returns true when the note takes the focus. */
  private createFromType = (type: NoteType, typed = ""): boolean => {
    const { wiki } = $tw;
    // A "none" kind's own actions open a page, which leaves the graph then, or only a dialog.
    if (type.focus !== "none" || !type.actions) this.leaveGraph();
    const topBefore = currentNote(wiki);
    const historyBefore = wiki.getTiddler(HISTORY_TITLE);
    const created = createNote($tw as unknown as NoteTypeTw, this, type, new Date(), typed);
    if (created) this.navigate(created);
    const top = currentNote(wiki);
    const navigated = top !== topBefore || wiki.getTiddler(HISTORY_TITLE) !== historyBefore;
    const title = created ?? (navigated ? top : undefined);
    if (title && type.focus === "text") focusNoteText(document, title);
    else if (title && type.focus === "title") wiki.addTiddler(new $tw.Tiddler({ title: NAME_NOTE_TITLE, text: title }));
    // A "none" kind that opens no note has put up a dialog, which keeps the focus.
    return type.focus === "none" || Boolean(title);
  };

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
          subwiki_list?: () => Promise<{ activeSubwikiId?: string | null; subwikis?: HeaderSubwikiRecord[] }>;
          subwiki_delete?: (id: string) => Promise<void>;
        };
      }
    ).__TW_TAURI_BRIDGE__;
    if (!bridge?.subwiki_list || !bridge.subwiki_delete) return;
    const list = await bridge.subwiki_list();
    const active = list.subwikis?.find((entry) => entry.id === list.activeSubwikiId);
    if (!active) return;
    const confirmed = await confirmInWiki({
      title: `Delete the subwiki “${active.name}”?`,
      text: "This permanently deletes its folder and every note in it.",
      action: "Delete subwiki",
    });
    if (!confirmed) return;
    await leaveWiki(async () => {
      const { subwikis } = await bridge.subwiki_list();
      if (subwikis?.some((entry) => entry.id === active.id)) await bridge.subwiki_delete(active.id);
      await reloadPage();
    });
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
    const currentTiddler = currentNote(wiki);
    return (
      <Header
        siteTitle={siteTitle}
        currentTiddler={currentTiddler}
        navigate={this.navigate}
        navigateOpenSolo={this.navigateOpenSolo}
        openCmdk={this.openCmdk}
        createFromType={this.createFromType}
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
  private listFieldValues = (fieldName: "status" | "author"): string[] => {
    const wiki = $tw.wiki;
    const values = new Set<string>();
    for (const title of dedupeTitles([...this.readStoryList(), ...this.readHidden()])) {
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

  /** The notes the filter took out of the story, less those deleted or trashed since. */
  private readHidden = (): string[] => {
    const trashed = trashedTitleSet($tw.wiki);
    return $tw.wiki.getTiddlerList(RIVER_HIDDEN_TITLE).filter((t) => $tw.wiki.getTiddler(t) && !trashed.has(t));
  };

  private writeHidden = (titles: string[]): void => {
    if (titles.length === 0) $tw.wiki.deleteTiddler(RIVER_HIDDEN_TITLE);
    else $tw.wiki.addTiddler(new $tw.Tiddler({ title: RIVER_HIDDEN_TITLE, list: titles }));
  };

  private applyRiverView = (requestedFilterMode: RiverFilterMode, requestedSortMode: RiverSortMode): void => {
    const wiki = $tw.wiki;
    const open = dedupeTitles([...this.readStoryList(), ...this.readHidden()]);
    if (open.length === 0) return;

    const filtered = open.filter((title) => {
      if (requestedFilterMode.type === "all") return true;
      // Built-in pages and missing notes have no status or author. They stay open.
      const fields = wiki.getTiddler(title)?.fields;
      if (title.startsWith("$:/") || !fields) return true;
      const candidates =
        requestedFilterMode.type === "status" ? extractStatusCandidates(fields) : extractAuthorCandidates(fields);
      return candidates.some((candidate) => normalizeValue(candidate) === normalizeValue(requestedFilterMode.value));
    });
    const dateField = requestedSortMode.field === "created" ? "created" : "modified";
    // The stored form sorts by time. String(date) starts with the weekday.
    const stamp = (title: string): string => wiki.getTiddler(title)?.getFieldStrings({ exclude: [] })[dateField] ?? "";
    const sorted = [...filtered].sort((a, b) => {
      const byDate =
        requestedSortMode.direction === "desc" ? stamp(b).localeCompare(stamp(a)) : stamp(a).localeCompare(stamp(b));
      return byDate || a.localeCompare(b);
    });
    this.setStoryList(sorted);
    this.writeHidden(open.filter((title) => !filtered.includes(title)));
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
    // A hidden note that is open again is no longer hidden, so that closing it keeps it closed.
    const hidden = this.readHidden();
    const stillHidden = hidden.filter((title) => !storyTitles.includes(title));
    if (stillHidden.length < hidden.length) this.writeHidden(stillHidden);
    const trashed = trashedTitleSet(wiki);
    const openCount = wiki.filterTiddlers("[list[$:/StoryList]]").length;
    const workspaceCount = wiki
      .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]]")
      .filter((title) => !trashed.has(title)).length;
    return (
      <RiverHeader
        openCount={openCount}
        workspaceCount={workspaceCount}
        onFilterChange={this.setFilterMode}
        onSortChange={this.setSortMode}
        filterEnabled={openCount > 0 || stillHidden.length > 0}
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
  protected renderReact(): ReactElement {
    const wiki = $tw.wiki;
    const activeTiddler = currentNote(wiki);
    const inboxCount = listInboxTitles(wiki).length;
    const remindersStore = parseReminderStore(wiki.getTiddlerText(REMINDERS_STORE_TITLE, ""));
    const remindersCount =
      countActiveReminders(Object.values(remindersStore.items), new Date()) +
      loadDeadlineWarnings(wiki, new Date()).filter((entry) => entry.daysDelta <= 0).length;
    return (
      <Sidebar
        activeTiddler={activeTiddler}
        inboxCount={inboxCount}
        remindersCount={remindersCount}
        reviewCount={hasView(SRS_REVIEW_VIEW_TITLE) ? loadDueCards().length : 0}
        navigate={closingDrawer(this.navigate)}
        navigateOpenSolo={closingDrawer(this.navigateOpenSolo)}
        navigateHome={closingDrawer(this.navigateHome)}
      />
    );
  }
}

class InspectorWidget extends ReactWidget {
  private detailsRequest = 0;
  private closeDetails = (): void => $tw.wiki.deleteTiddler(DETAILS_TITLE);

  /** The base class ignores `$:/temp/` changes. */
  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (changedTiddlers[DETAILS_TITLE]) {
      if ($tw.wiki.tiddlerExists(DETAILS_TITLE)) this.detailsRequest += 1;
      this._root?.render(this.renderReact());
    }
    return super.refresh(changedTiddlers);
  }

  protected renderReact(): ReactElement {
    const wiki = $tw.wiki;
    const story = wiki.filterTiddlers("[list[$:/StoryList]]");
    const focusedTitle = currentNote(wiki);
    const detailsTitle = wiki.getTiddlerText(DETAILS_TITLE, "");
    return (
      <Inspector
        focusedTitle={focusedTitle}
        detailsTitle={story.includes(detailsTitle) ? detailsTitle : ""}
        detailsRequest={this.detailsRequest}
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
    if (!api || !hasAgents()) return <></>;
    if (!hasAgentHost()) return <DesktopOnlyDock />;
    const saveProvider = (provider: AiProvider) =>
      $tw.wiki.addTiddler(new $tw.Tiddler({ title: ORCHESTRATOR_PROVIDER_TITLE, text: provider }));
    return (
      <AgentDock
        api={api}
        needsInput={readTasks($tw.wiki).filter((task) => task.status === "needs-input")}
        onOpenBoard={hasAgentBoard() ? () => this.navigateOpenSolo(BOARD_VIEW_TITLE) : undefined}
        onOpenNote={this.navigate}
        onOrchestratorProvider={saveProvider}
        store={getAgentStore(api)}
      />
    );
  }
}

/** `<$tiddly-agent-board/>`: the agents' board, re-rendered as task cards change. */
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
    if (!api || !hasAgentHost()) return;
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

/** `<$tiddly-org-off-notice/>`: above an Org note while Org-mode is off. */
class OrgOffNoticeWidget extends ReactWidget {
  protected renderReact(): ReactElement {
    return (
      <OrgOffNotice
        // A note window has one note and no way to reload the main window's wiki.
        canOpenSettings={!$tw.wiki.getTiddler("$:/state/tiddly-shell/note-window")}
        onDismiss={() =>
          $tw.wiki.addTiddler(new $tw.Tiddler({ title: "$:/config/tiddly-org/off-callout", text: "hide" }))
        }
      />
    );
  }
}

// ─── Register ───────────────────────────────────────────────────────────────

if ($tw.browser) {
  if ($tw.browser && $tw.hooks) {
    installNoteLinks($tw as unknown as Parameters<typeof installNoteLinks>[0], {
      address: () => (window.parent as Window).__TIDDLY_WIKI_ADDRESS__,
      onMessage: onShellMessage,
      post: (message) => window.parent.postMessage(message, "*"),
    });
    const shell = window.parent as Window;
    installNoteWindow($tw as unknown as Parameters<typeof installNoteWindow>[0], {
      note: shell.__TIDDLY_NOTE__,
      canOpenWindows: Boolean(shell.__TIDDLY_NOTE_WINDOWS__),
      openWindow: (title) => shell.postMessage({ type: "tiddly:open-note-window", title }, "*"),
      closeWindow: () => shell.postMessage({ type: "tiddly:close-window" }, "*"),
    });
    // After the note window, which takes a new note out of the story before the note view reads it.
    installNoteView($tw as unknown as Parameters<typeof installNoteView>[0]);
    installNoteMenu(
      (callback) => $tw.hooks?.addHook("th-page-refreshed", callback),
      () => $tw.popup,
    );
  }

  exports["tiddly-header"] = HeaderWidget;
  exports["tiddly-river-header"] = RiverHeaderWidget;
  exports["tiddly-sidebar"] = SidebarWidget;
  exports["tiddly-inspector"] = InspectorWidget;
  exports["tiddly-ai-actions"] = AiActionsWidget;
  exports["tiddly-agent-board"] = AgentBoardWidget;
  exports["tiddly-agent-dock"] = AgentDockWidget;
  exports["tiddly-org-off-notice"] = OrgOffNoticeWidget;
  watchAgentBoard(installTiddlyAi($tw));
  installConfirmDialog();
  installNotice();
  installConflictNotice();
  installCoreConfirm($tw as unknown as Parameters<typeof installCoreConfirm>[0]);
  installTagIndex($tw as unknown as Parameters<typeof installTagIndex>[0]);
  installHistoryRename(window, $tw as unknown as Parameters<typeof installHistoryRename>[1]);
  installOrgPlainText($tw.Wiki.parsers);
  installOrgTitle($tw as unknown as Parameters<typeof installOrgTitle>[0]);
  installTreeClone($tw as unknown as Parameters<typeof installTreeClone>[0]);
  installDraftMerge($tw as unknown as Parameters<typeof installDraftMerge>[0]);
  // The declared $tw type covers the shell only; the full wiki has allTitles/getPluginInfo.
  installPluginTools(window, $tw as unknown as Parameters<typeof installPluginTools>[1]);
  leaveWiki = installLeaveWiki(window, () => $tw.syncer as ReturnType<Parameters<typeof installLeaveWiki>[1]>);
  installMarkdownConvert(window, $tw as unknown as Parameters<typeof installMarkdownConvert>[1]);
  void runPreview(window, $tw as unknown as Parameters<typeof runPreview>[1]);
  // A form in a note has no submit handler, so it would load its address in place of the wiki.
  window.addEventListener("submit", (event) => {
    const method = event.submitter?.getAttribute("formmethod") ?? (event.target as Element).getAttribute("method");
    if (method?.toLowerCase() !== "dialog") event.preventDefault();
  });
}
function normalizeValue(value: string): string {
  return value.trim().toLowerCase();
}
