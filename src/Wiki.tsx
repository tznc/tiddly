import { useEffect, useState } from "react";

import { installTauriBridge, removeTauriBridge } from "./wiki/bridge";

const WIKI_SRC = "/wiki/index.html";

function Wiki() {
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    installTauriBridge();
    return () => {
      removeTauriBridge();
    };
  }, []);

  return (
    <main className="wiki-app">
      {!isLoaded ? (
        <div className="wiki-loading" aria-live="polite">
          <div className="wiki-loading__card">
            <p className="wiki-loading__eyebrow">TiddlyWiki</p>
            <h1 className="wiki-loading__title">Loading local workspace</h1>
            <p className="wiki-loading__copy">
              Booting the embedded wiki and attaching the Tauri sync bridge.
            </p>
          </div>
        </div>
      ) : null}
      <iframe
        className="wiki-frame"
        src={WIKI_SRC}
        title="TiddlyWiki"
        sandbox="allow-scripts allow-same-origin"
        onLoad={() => {
          setIsLoaded(true);
        }}
      />
    </main>
  );
}

export default Wiki;
