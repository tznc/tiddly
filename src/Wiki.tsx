import { useEffect, useState } from "react";

import { bridge, installTauriBridge, removeTauriBridge } from "./wiki/bridge";

// Install the bridge on the parent window eagerly so window.parent.__TW_TAURI_BRIDGE__
// is already set before any iframe element is created. This prevents a race where
// TiddlyWiki's boot calls getStatus() before the onLoad handler fires.
installTauriBridge();

const WIKI_SRC = "/wiki/index.html";

interface WikiProps {
  wikiId: string;
}

function Wiki({ wikiId }: WikiProps) {
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    setIsLoaded(false);
    // Re-install in case a previous cleanup removed it (e.g. wiki switch).
    installTauriBridge();
    return () => {
      removeTauriBridge();
    };
  }, [wikiId]);

  return (
    <section className="wiki-app">
      {!isLoaded ? (
        <div className="wiki-loading" aria-live="polite">
          <div className="wiki-loading__card">
            <p className="wiki-loading__eyebrow">TiddlyWiki</p>
            <h2 className="wiki-loading__title">Loading active wiki</h2>
            <p className="wiki-loading__copy">
              Attaching the sync bridge and opening the selected workspace.
            </p>
          </div>
        </div>
      ) : null}
      <iframe
        className="wiki-frame"
        key={wikiId}
        ref={(frame) => {
          const hasWindow = !!frame?.contentWindow;
          console.info("[tiddly] iframe ref", { hasWindow });
          if (frame?.contentWindow) {
            frame.contentWindow.__TW_TAURI_BRIDGE__ = bridge;
          }
        }}
        onLoad={(event) => {
          const frame = event.currentTarget as HTMLIFrameElement;
          const hasWindow = !!frame.contentWindow;
          console.info("[tiddly] iframe onLoad", { hasWindow });
          if (frame.contentWindow) {
            frame.contentWindow.__TW_TAURI_BRIDGE__ = bridge;
          }
          setIsLoaded(true);
        }}
        sandbox="allow-scripts allow-same-origin allow-modals"
        src={WIKI_SRC}
        title="TiddlyWiki"
      />
    </section>
  );
}

export default Wiki;
