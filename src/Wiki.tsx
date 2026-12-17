import { useEffect, useRef, useState } from "react";

import { listen } from "@tauri-apps/api/event";

import { listPlugins, twGetTiddler, twPutTiddler } from "./lib/api";
import SettingsDialog from "./SettingsDialog";
import { applyUiTheme, installThemeStyles } from "./themes/apply";
import { THEME_CONFIG_TITLE } from "./themes/first-party";
import TiddlerImportDropzone from "./TiddlerImportDropzone";
import { SyncPanelHost } from "./sync/SyncPanelHost";
import { SyncProvider } from "./sync/SyncProvider";
import {
  applyThemeModeClass,
  THEME_MODE_STORAGE_KEY,
  THEME_TIDDLER_TITLE,
  TIDDLY_THEME_TITLE,
} from "./wiki/theme-mode";
import { bridge, installTauriBridge, removeTauriBridge } from "./wiki/bridge";

// Install the bridge on the parent window eagerly so window.parent.__TW_TAURI_BRIDGE__
// is already set before any iframe element is created. This prevents a race where
// TiddlyWiki's boot calls getStatus() before the onLoad handler fires.
installTauriBridge();

interface WikiProps {
  wikiId: string;
}

/** The wiki reads `disabledPlugins` before TiddlyWiki boots (disabled-plugins-preload). */
function wikiIframeSrc(disabledPlugins: string[]): string {
  const base =
    typeof window !== "undefined" && window.__TIDDLY_WIKI_IFRAME_SRC__
      ? window.__TIDDLY_WIKI_IFRAME_SRC__
      : "/wiki/index.html";
  if (disabledPlugins.length === 0) return base;
  return `${base}?disabledPlugins=${encodeURIComponent(JSON.stringify(disabledPlugins))}`;
}

/**
 * Wiki component that wraps the TiddlyWiki iframe.
 */
function Wiki({ wikiId }: WikiProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [disabledPlugins, setDisabledPlugins] = useState<string[] | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    // The shell shares the wiki's UI theme, read from the wiki's own config tiddler.
    let cancelled = false;
    installThemeStyles();
    twGetTiddler(THEME_CONFIG_TITLE)
      .then((fields) => !cancelled && applyUiTheme(fields.text))
      .catch(() => !cancelled && applyUiTheme(null));
    return () => {
      cancelled = true;
    };
  }, [wikiId]);

  useEffect(() => {
    let cancelled = false;
    setDisabledPlugins(null);
    listPlugins()
      .then((list) => !cancelled && setDisabledPlugins(list.disabled))
      .catch((err) => {
        console.error("[tiddly] failed to read plugin settings", err);
        if (!cancelled) setDisabledPlugins([]);
      });
    return () => {
      cancelled = true;
    };
  }, [wikiId]);

  useEffect(() => {
    // Only opens the dialog. The message carries no data, and settings change only
    // through the dialog's own controls, so the sender needs no check.
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "tiddly:open-settings") setSettingsOpen(true);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    // Re-install in case a previous cleanup removed it (e.g. wiki switch).
    installTauriBridge();
    return () => {
      removeTauriBridge();
    };
  }, [wikiId]);

  useEffect(() => {
    const unlisten = listen<boolean>("toggle-theme", async (event) => {
      const isDark = !event.payload;
      localStorage.setItem(THEME_MODE_STORAGE_KEY, String(!isDark));
      applyThemeModeClass(isDark);
      if (iframeRef.current?.contentDocument) {
        applyThemeModeClass(isDark, iframeRef.current.contentDocument);
      }
      try {
        await twPutTiddler(THEME_TIDDLER_TITLE, { title: THEME_TIDDLER_TITLE, text: TIDDLY_THEME_TITLE });
      } catch (err) {
        console.error("[tiddly] failed to save theme preference", err);
      }
    });
    return () => { unlisten.then((fn) => fn()); };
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
    const unlisten = listen("open-export-wiki", () => {
      iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:open-export-modal" }, "*");
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const unlisten = listen("open-settings", () => setSettingsOpen(true));
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const openAdvancedSettings = () => {
    setSettingsOpen(false);
    iframeRef.current?.contentWindow?.postMessage(
      { type: "tiddly:navigate-open-solo", title: "$:/ControlPanel" },
      "*",
    );
  };

  const reloadFromDisk = () => {
    iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:tiddlers-imported" }, "*");
  };

  return (
    <SyncProvider wikiId={wikiId} onPulled={reloadFromDisk}>
      <section className="relative min-h-0">
        {disabledPlugins && (
          <iframe
            className="block min-h-screen w-full border-0 bg-background"
            key={`${wikiId}:${disabledPlugins.join("\n")}`}
            ref={iframeRef}
            onLoad={(event) => {
              const frame = event.currentTarget as HTMLIFrameElement;
              const hasWindow = !!frame.contentWindow;
              console.info("[tiddly] iframe onLoad", { hasWindow });
              if (frame.contentWindow) {
                frame.contentWindow.__TW_TAURI_BRIDGE__ = bridge;
              }
            }}
            sandbox="allow-scripts allow-same-origin allow-modals"
            src={wikiIframeSrc(disabledPlugins)}
            title="TiddlyWiki"
          />
        )}
        <TiddlerImportDropzone onImported={reloadFromDisk} />
      </section>
      <SyncPanelHost />
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onPluginsChanged={setDisabledPlugins}
        onOpenAdvanced={openAdvancedSettings}
        onWikiChanged={reloadFromDisk}
      />
    </SyncProvider>
  );
}

export default Wiki;
