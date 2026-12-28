import { openUrl } from "@tauri-apps/plugin-opener";
import { type RefObject, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { listen } from "@tauri-apps/api/event";

import { pluginBootState, setPluginDisabled, setWorkflowsEnabled, twGetTiddler, wikiFileWarnings } from "./lib/api";
import { focusWikiAfterDialogs } from "./lib/focus-wiki";
import { choseToStay, leaveWiki } from "./lib/leave-wiki";
import { listenInWindow } from "./lib/listen-in-window";
import {
  didStartFreeze,
  faultyPlugins,
  forgetRepair,
  markRepaired,
  markStarted,
  markStartedWell,
  markStarting,
  SETTLE_MS,
} from "./lib/plugin-start";
import { isFeatureEnabled, previewDisabledPlugins } from "./lib/feature-flags";
import { Button } from "./components/button";
import { NoteLinksHost } from "./NoteLinks";
import { NotesLoading } from "./NotesLoading";
import SettingsDialog, { type ConvertedNotes } from "./SettingsDialog";
import { applyUiTheme, installThemeStyles } from "./themes/apply";
import { COLOR_SCHEME_TITLE, STYLE_CONFIG_TITLE, tiddlySlug } from "./themes/contract";
import { THEME_CONFIG_TITLE } from "./themes/first-party";
import { usePluginTools } from "./usePluginTools";
import TiddlerImportDropzone from "./TiddlerImportDropzone";
import { SRS_REVIEW_VIEW_TITLE } from "./wiki/plugins/tiddly-srs/srs-core";
import { PublishHost } from "./publish/PublishHost";
import { SaveToAccount } from "./sync/SaveToAccountBanner";
import { BrowserWikisHost } from "./web/BrowserWikisHost";
import { openedWiki } from "./web/open-wiki";
import { SyncPanelHost } from "./sync/SyncPanelHost";
import type { PresencePeer } from "./sync/realtime";
import { SyncProvider } from "./sync/SyncProvider";
import { applyThemeModeClass, THEME_MODE_STORAGE_KEY, THEME_TIDDLER_TITLE } from "./wiki/theme-mode";
import { bridge, installTauriBridge, removeTauriBridge } from "./wiki/bridge";
import { workshopAt } from "./workshop-at";
import { installLinkClicks } from "./wiki/plugins/lib/link-clicks";
import { onWikiMessage } from "./wiki/plugins/lib/messages";

const goTo = (url: string, replace = false) => (replace ? window.location.replace(url) : window.location.assign(url));

// Install the bridge on the parent window eagerly so window.parent.__TW_TAURI_BRIDGE__
// is already set before any iframe element is created. This prevents a race where
// TiddlyWiki's boot calls getStatus() before the onLoad handler fires.
installTauriBridge();

/** The wiki's frame may not open windows, so the shell opens its web links and its plugins'. */
const openWebLink = (url: string) => {
  if (import.meta.env.MODE === "web") window.open(url, "_blank", "noopener,noreferrer");
  else void openUrl(url);
};

type IframeTw = Window & { $tw?: { wiki?: { getTiddlerText: (title: string) => string | undefined } } };

interface WikiProps {
  wikiId: string;
  iframeRef: RefObject<HTMLIFrameElement>;
}

/** The wiki reads `disabledPlugins` before TiddlyWiki boots (disabled-plugins-preload). */
function wikiIframeSrc(disabledPlugins: string[]): string {
  const base =
    typeof window !== "undefined" && window.__TIDDLY_WIKI_IFRAME_SRC__
      ? window.__TIDDLY_WIKI_IFRAME_SRC__
      : `${import.meta.env.BASE_URL}wiki/index.html`;
  // TiddlyWiki opens the note in the hash alone, in place of the default notes.
  const note = window.__TIDDLY_NOTE__ === undefined ? "" : `#${encodeURIComponent(window.__TIDDLY_NOTE__)}`;
  if (disabledPlugins.length === 0) return base + note;
  return `${base}?disabledPlugins=${encodeURIComponent(JSON.stringify(disabledPlugins))}${note}`;
}

/**
 * Wiki component that wraps the TiddlyWiki iframe.
 */
function Wiki({ wikiId, iframeRef }: WikiProps) {
  const [wikiDocument, setWikiDocument] = useState<Document | null>(null);
  const [disabledPlugins, setDisabledPlugins] = useState<string[] | null>(null);
  /** Counts the wiki's starts. As the frame's key it loads the wiki again, also with the same plugins off. */
  const [starts, setStarts] = useState(0);
  /** Also counts the loads that the frame makes by itself. */
  const [pageLoads, setPageLoads] = useState(0);
  // Bumped when Settings changes a plugin, to re-read the boot state and reboot the wiki.
  const [bootRequest, setBootRequest] = useState(0);
  /** Names of the plugins that were turned off because the wiki did not start with them. */
  const [turnedOff, setTurnedOff] = useState<string[]>([]);
  // Set when the wiki still does not start: it reboots with every installed pack off.
  const [safeMode, setSafeMode] = useState(false);
  // The mark of a frozen start stays, so every start is safe until the user changes that.
  const keepsMark = useRef(false);
  useEffect(() => {
    keepsMark.current = false;
    setSafeMode(false);
    setTurnedOff([]);
  }, [wikiId]);
  const forgetFailure = () => {
    keepsMark.current = false;
    markStarted(wikiId);
    forgetRepair(wikiId);
    setTurnedOff([]);
  };
  const repair = useRef<Promise<void> | null>(null);
  /** After a failed start: turns off the plugins at fault, or starts in safe mode when none is known. */
  const recover = (isFrozen: boolean, stack?: string) => {
    const turnOff = async () => {
      const { approved, disabled } = await pluginBootState();
      const on = approved.filter(({ title }) => !disabled.includes(title));
      const faulty = faultyPlugins(wikiId, on, stack);
      for (const { title } of faulty) await setPluginDisabled(title, true);
      return faulty.map(({ title, name }) => name || title);
    };
    // One at a time: React runs effects twice in development.
    repair.current ??= turnOff()
      .catch((error): string[] => {
        console.error("[tiddly] failed to turn off the plugin", error);
        return [];
      })
      .then((names) => {
        repair.current = null;
        if (names.length === 0) {
          keepsMark.current = isFrozen;
          setSafeMode(true);
          return;
        }
        markStarted(wikiId);
        markRepaired(wikiId);
        setTurnedOff(names);
        setBootRequest((n) => n + 1);
      });
  };
  // Packs pending review, passed along with agent tool calls (the iframe cannot tell).
  const pendingPlugins = useRef<string[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState("plugins");
  const openSettings = (tab = "plugins") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  useEffect(() => focusWikiAfterDialogs(() => iframeRef.current), [iframeRef]);

  useEffect(() => {
    // The shell shares the wiki's UI theme, read from the wiki's own config tiddler.
    let cancelled = false;
    installThemeStyles();
    const text = (title: string) =>
      twGetTiddler(title).then(
        (fields) => fields.text,
        () => undefined,
      );
    Promise.all([text(THEME_TIDDLER_TITLE), text(STYLE_CONFIG_TITLE), text(THEME_CONFIG_TITLE)]).then(
      ([theme, style, legacy]) => !cancelled && applyUiTheme(tiddlySlug({ theme, style, legacy })),
    );
    return () => {
      cancelled = true;
    };
  }, [wikiId]);

  useEffect(() => {
    let cancelled = false;
    setDisabledPlugins(null);
    // The web app has no workflow scheduler and rejects this.
    setWorkflowsEnabled(isFeatureEnabled("workflows")).catch(() => {});
    if (!safeMode && didStartFreeze(wikiId)) {
      console.error("[tiddly] a plugin froze the last start");
      recover(true);
      return;
    }
    pluginBootState()
      .then((state) => {
        if (cancelled) return;
        pendingPlugins.current = state.pending;
        const approved = safeMode ? [] : state.approved;
        // Read synchronously by user-plugins-preload in the iframe, before TiddlyWiki boots.
        window.__TIDDLY_BOOT_PLUGINS__ = approved;
        if (approved.length > 0) markStarting(wikiId);
        else if (!safeMode) markStartedWell(wikiId, []);
        const disabled = safeMode
          ? [...state.disabled, ...state.approved.map((fields) => fields.title)]
          : state.disabled;
        setDisabledPlugins([...new Set([...disabled, ...previewDisabledPlugins()])]);
        setStarts((n) => n + 1);
      })
      .catch((err) => {
        console.error("[tiddly] failed to read plugin settings", err);
        if (cancelled) return;
        window.__TIDDLY_BOOT_PLUGINS__ = [];
        setDisabledPlugins(previewDisabledPlugins());
        setStarts((n) => n + 1);
      });
    return () => {
      cancelled = true;
    };
  }, [wikiId, bootRequest, safeMode]);

  useEffect(() => {
    return onWikiMessage(({ type, tab, url, message, stack }) => {
      if (type === "tiddly:open-settings") openSettings(typeof tab === "string" ? tab : undefined);
      if (type === "tiddly:open-workshop-guide") {
        openWebLink("https://tiddly.app/docs/reference/plugins/tiddly-workshop/");
      }
      // A plugin's web link. Only http(s) may reach the system browser.
      if (type === "tiddly:open-link" && typeof url === "string" && /^https?:\/\//i.test(url)) openWebLink(url);
      if (type === "tiddly:boot-error" && window.__TIDDLY_BOOT_PLUGINS__?.length) {
        markStarted(wikiId);
        console.error("[tiddly] a plugin broke boot", message);
        recover(false, String(stack ?? ""));
      }
    });
  }, [wikiId]);

  useEffect(() => {
    let timer = 0;
    // The timer cannot run while a plugin that hangs right after the start holds the page.
    const stop = onWikiMessage(({ type }) => {
      if (type !== "tiddly:booted") return;
      window.clearTimeout(timer);
      const packs = window.__TIDDLY_BOOT_PLUGINS__ ?? [];
      // Safe mode says nothing about the plugins, which are off then.
      timer = window.setTimeout(() => packs.length > 0 && markStartedWell(wikiId, packs), SETTLE_MS);
    });
    const onLeave = () => {
      if (!keepsMark.current) markStarted(wikiId);
    };
    window.addEventListener("pagehide", onLeave);
    return () => {
      stop();
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", onLeave);
      onLeave();
    };
  }, [wikiId]);

  /** Loads the wiki again. That drops unsaved Org source, so the user is asked first, as on leaving. */
  const reboot = (start: () => void) => {
    const beforeAsk = () => setSettingsOpen(false); // It would cover the question, which the wiki draws.
    leaveWiki(iframeRef.current, async () => start(), { beforeAsk }).catch((reason) => {
      if (!choseToStay(reason)) toast.error(String(reason));
    });
  };
  const rebootForPlugins = () =>
    reboot(() => {
      forgetFailure();
      setBootRequest((n) => n + 1);
    });

  const pluginReview = usePluginTools({ iframeRef, pending: pendingPlugins, onPluginsChanged: rebootForPlugins });

  useEffect(() => {
    if (!wikiDocument) return;
    return installLinkClicks(wikiDocument, (href) => /^https?:\/\//i.test(href), openWebLink);
  }, [wikiDocument]);

  useEffect(() => {
    // Re-install in case a previous cleanup removed it (e.g. wiki switch).
    installTauriBridge();
    return () => {
      removeTauriBridge();
    };
  }, [wikiId]);

  useEffect(() => {
    const unlisten = listen<boolean>("toggle-theme", (event) => {
      // A theme with a single color scheme has no light/dark toggle.
      const tw = (iframeRef.current?.contentWindow as IframeTw | null | undefined)?.$tw;
      const scheme = tw?.wiki?.getTiddlerText(COLOR_SCHEME_TITLE);
      if (scheme && scheme !== "both") return;
      const isDark = !event.payload;
      localStorage.setItem(THEME_MODE_STORAGE_KEY, String(!isDark));
      applyThemeModeClass(isDark);
      if (iframeRef.current?.contentDocument) {
        applyThemeModeClass(isDark, iframeRef.current.contentDocument);
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    // Files may have changed on disk while the window was in the background.
    const unlisten = listen("tauri://focus", () => {
      iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:window-focused" }, "*");
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    // Files that share a title can arrive at any time, from a cloud folder for example.
    let shown = new Set<string>();
    let left = false;
    const check = async () => {
      const warnings = new Set(await wikiFileWarnings());
      if (left) return;
      for (const warning of shown) if (!warnings.has(warning)) toast.dismiss(warning);
      for (const warning of warnings) {
        if (shown.has(warning)) continue;
        toast.warning(warning, { id: warning, duration: Number.POSITIVE_INFINITY, closeButton: true });
      }
      shown = warnings;
    };
    void check().catch(console.warn);
    const timer = window.setInterval(() => void check().catch(console.warn), 15_000);
    return () => {
      left = true;
      window.clearInterval(timer);
      for (const warning of shown) toast.dismiss(warning);
    };
  }, [wikiId]);

  useEffect(() => {
    // The Rust watcher saw files of this wiki change on disk.
    const unlisten = listenInWindow("wiki-files-changed", () => {
      iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:files-changed" }, "*");
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const unlisten = listenInWindow("open-export-wiki", () => {
      iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:open-export-modal" }, "*");
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const unlisten = listenInWindow("open-settings", () => openSettings());
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const openAdvancedSettings = () => {
    setSettingsOpen(false);
    iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:navigate-open-solo", title: "$:/ControlPanel" }, "*");
  };

  const reloadFromDisk = () => {
    iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:tiddlers-imported" }, "*");
  };

  const showPeers = (peers: PresencePeer[]) => {
    iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:presence-peers", peers }, "*");
  };

  const convertExistingNotes = async (): Promise<ConvertedNotes> => {
    const frame = iframeRef.current?.contentWindow as
      | (Window & { __TIDDLY_CONVERT_TO_MARKDOWN__?: () => { converted: string[]; kept: string[] } })
      | null
      | undefined;
    const convert = frame?.__TIDDLY_CONVERT_TO_MARKDOWN__;
    if (!convert) throw new Error("The wiki is still loading. Try again in a moment.");
    const { converted, kept } = convert();
    return { converted: converted.length, kept: kept.length };
  };

  return (
    <SyncProvider wikiId={wikiId} onPulled={reloadFromDisk} onPeers={showPeers}>
      {/* One screen tall: a bar above the wiki shrinks the wiki instead of scrolling the page. */}
      <section className="relative flex h-screen min-h-0 flex-col">
        {(safeMode || turnedOff.length > 0) && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-end gap-2 border-b border-border bg-muted px-4 py-2 text-sm in-[.overlay-title-bar]:min-h-(--title-bar-height) in-[.overlay-title-bar]:pl-(--window-buttons-width) max-md:[&_button]:h-11"
          >
            <span className="min-w-60 flex-1">
              {safeMode
                ? "Safe mode: an installed plugin stopped the wiki from starting, so installed plugins are off."
                : `${turnedOff.join(", ")} stopped the wiki from starting, so ${turnedOff.length > 1 ? "they are" : "it is"} off.`}
            </span>
            <Button size="sm" onClick={() => openSettings()}>
              Open plugin settings
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!safeMode) return setTurnedOff([]);
                reboot(() => {
                  forgetFailure();
                  setSafeMode(false);
                });
              }}
            >
              {safeMode ? "Restart normally" : "Dismiss"}
            </Button>
          </div>
        )}
        <NoteLinksHost wikiId={wikiId} />
        <SaveToAccount frame={iframeRef} />
        {import.meta.env.MODE === "web" && <BrowserWikisHost frame={iframeRef} activeId={openedWiki.id} go={goTo} />}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {disabledPlugins && (
            <iframe
              className="block min-h-0 w-full flex-1 border-0 bg-background"
              key={`${wikiId}:${starts}`}
              ref={iframeRef}
              onLoad={(event) => {
                const frame = event.currentTarget as HTMLIFrameElement;
                const hasWindow = !!frame.contentWindow;
                console.info("[tiddly] iframe onLoad", { hasWindow });
                if (frame.contentWindow) {
                  frame.contentWindow.__TW_TAURI_BRIDGE__ = bridge;
                }
                setWikiDocument(frame.contentDocument);
                setPageLoads((n) => n + 1);
              }}
              sandbox="allow-scripts allow-same-origin allow-modals allow-forms"
              src={wikiIframeSrc(disabledPlugins)}
              aria-label="TiddlyWiki"
            />
          )}
          <NotesLoading key={`${wikiId}:${starts}:${pageLoads}`} frame={iframeRef} />
        </div>
        <TiddlerImportDropzone
          onImported={reloadFromDisk}
          onReviewPlugins={() => openSettings()}
          onReviewCards={
            disabledPlugins?.includes("$:/plugins/tiddly-srs")
              ? undefined
              : () =>
                  iframeRef.current?.contentWindow?.postMessage(
                    { type: "tiddly:navigate-open-solo", title: SRS_REVIEW_VIEW_TITLE },
                    "*",
                  )
          }
          getWorkshop={(point) => workshopAt(iframeRef.current, point)}
          wikiDocument={wikiDocument}
        />
        {pluginReview}
      </section>
      <SyncPanelHost />
      <PublishHost wikiId={wikiId} />
      <SettingsDialog
        open={settingsOpen}
        tab={settingsTab}
        onOpenChange={setSettingsOpen}
        onPluginsChanged={rebootForPlugins}
        onStorageChanged={reloadFromDisk}
        onConvertExisting={convertExistingNotes}
        onOpenAdvanced={openAdvancedSettings}
        onWikiChanged={reloadFromDisk}
      />
    </SyncProvider>
  );
}

export default Wiki;
