import { useEffect, useRef } from "react";

import { listen } from "@tauri-apps/api/event";

import { twPutTiddler } from "./lib/api";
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

function wikiIframeSrc(): string {
  if (typeof window !== "undefined" && window.__TIDDLY_WIKI_IFRAME_SRC__) {
    return window.__TIDDLY_WIKI_IFRAME_SRC__;
  }
  return "/wiki/index.html";
}

/**
 * Wiki component that wraps the TiddlyWiki iframe.
 */
function Wiki({ wikiId }: WikiProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);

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
    const unlisten = listen("open-settings", () => {
      iframeRef.current?.contentWindow?.postMessage(
        { type: "tiddly:navigate-open-solo", title: "$:/ControlPanel" },
        "*",
      );
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const reloadFromDisk = () => {
    iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:tiddlers-imported" }, "*");
  };

  return (
    <SyncProvider wikiId={wikiId} onPulled={reloadFromDisk}>
      <section className="relative min-h-0">
        <iframe
          className="block min-h-screen w-full border-0 bg-background"
          key={wikiId}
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
          src={wikiIframeSrc()}
          title="TiddlyWiki"
        />
        <TiddlerImportDropzone onImported={reloadFromDisk} />
      </section>
      <SyncPanelHost />
    </SyncProvider>
  );
}

export default Wiki;
