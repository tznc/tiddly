import { useEffect, useState } from "react";

import {
  type StartupState,
  createMobileWiki,
  getStartupState,
  listenToAppStateChanged,
  openDesktopWiki,
  openRecentWiki,
  switchWiki,
} from "./app/bridge";
import Wiki from "./Wiki";

function App() {
  const [startupState, setStartupState] = useState<StartupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    void getStartupState()
      .then((state) => {
        if (!cancelled) {
          setStartupState(state);
        }
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(String(reason));
        }
      });

    void listenToAppStateChanged((state) => {
      if (!cancelled) {
        setStartupState(state);
      }
    }).then((unlisten) => {
      unsubscribe = unlisten;
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  async function runTransition(factory: () => Promise<StartupState>) {
    setError(null);
    setIsMutating(true);
    try {
      const nextState = await factory();
      setStartupState(nextState);
      setIsDrawerOpen(false);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setIsMutating(false);
    }
  }

  if (error) {
    return (
      <main className="app-shell">
        <section className="status-card">
          <p className="status-card__eyebrow">Error</p>
          <h1 className="status-card__title">Could not open the workspace</h1>
          <p className="status-card__copy">{error}</p>
        </section>
      </main>
    );
  }

  if (!startupState) {
    return (
      <main className="app-shell">
        <section className="status-card">
          <p className="status-card__eyebrow">Starting</p>
          <h1 className="status-card__title">Preparing your workspace</h1>
          <p className="status-card__copy">
            Loading wiki metadata and selecting the active folder.
          </p>
        </section>
      </main>
    );
  }

  if (startupState.platform === "desktop" && startupState.onboarding) {
    return (
      <main className="app-shell app-shell--onboarding">
        <section className="onboarding">
          <div className="onboarding__hero">
            <p className="status-card__eyebrow">Desktop</p>
            <h1 className="status-card__title">Open a wiki folder</h1>
            <p className="status-card__copy">
              Choose an existing TiddlyWiki folder or any empty folder to provision a new wiki in
              place.
            </p>
            <button
              className="primary-button"
              disabled={isMutating}
              onClick={() => {
                void runTransition(() => openDesktopWiki());
              }}
              type="button"
            >
              Open Wiki…
            </button>
          </div>
          <section className="recent-panel" aria-label="Recent wikis">
            <h2 className="recent-panel__title">Recent Wikis</h2>
            {startupState.recentWikis.length === 0 ? (
              <p className="recent-panel__empty">No recent folders yet.</p>
            ) : (
              <ul className="recent-panel__list">
                {startupState.recentWikis.map((wiki) => (
                  <li key={wiki.id}>
                    <button
                      className="recent-panel__item"
                      disabled={isMutating}
                      onClick={() => {
                        void runTransition(() => openRecentWiki(wiki.id));
                      }}
                      type="button"
                    >
                      <span>{wiki.displayName}</span>
                      <code>{wiki.rootPath}</code>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </section>
      </main>
    );
  }

  const currentWiki = startupState.currentWiki;
  if (!currentWiki) {
    return null;
  }

  const isMobile = startupState.platform === "mobile";

  return (
    <main className={`app-shell ${isMobile ? "app-shell--mobile" : "app-shell--desktop"}`}>
      <header className="workspace-header">
        {isMobile ? (
          <button
            aria-label="Toggle wiki drawer"
            className="workspace-header__menu"
            onClick={() => {
              setIsDrawerOpen((open) => !open);
            }}
            type="button"
          >
            ≡
          </button>
        ) : null}
        <div className="workspace-header__meta">
          <p className="workspace-header__eyebrow">
            {isMobile ? "Mobile workspace" : "Desktop workspace"}
          </p>
          <h1 className="workspace-header__title">{currentWiki.displayName}</h1>
          <p className="workspace-header__path">{currentWiki.rootPath}</p>
        </div>
      </header>
      {isMobile ? (
        <aside className={`mobile-drawer ${isDrawerOpen ? "mobile-drawer--open" : ""}`}>
          <div className="mobile-drawer__header">
            <h2>Wikis</h2>
            <button
              className="mobile-drawer__action"
              disabled={isMutating}
              onClick={() => {
                const name = window.prompt("Name the new wiki");
                if (!name) {
                  return;
                }
                void runTransition(() => createMobileWiki(name));
              }}
              type="button"
            >
              New Wiki
            </button>
          </div>
          <ul className="mobile-drawer__list">
            {startupState.mobileWikis.map((wiki) => (
              <li key={wiki.id}>
                <button
                  className={`mobile-drawer__item ${
                    wiki.id === currentWiki.id ? "mobile-drawer__item--active" : ""
                  }`}
                  disabled={isMutating}
                  onClick={() => {
                    void runTransition(() => switchWiki(wiki.id));
                  }}
                  type="button"
                >
                  <span>{wiki.displayName}</span>
                  <code>{wiki.rootPath}</code>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      ) : null}
      <Wiki wikiId={currentWiki.id} />
    </main>
  );
}

export default App;
