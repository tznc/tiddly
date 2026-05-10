import { useEffect, useState } from "react";

import {
  type StartupState,
  type WikiSummary,
  getStartupState,
  listenToAppStateChanged,
  listenToOpenRecentWikisPicker,
  openDesktopWiki,
  openRecentWiki,
} from "./app/bridge";
import { cn } from "./lib/utils";
import { Button } from "./wiki/plugins/components/ui/button";
import Wiki from "./Wiki";

function App() {
  const [startupState, setStartupState] = useState<StartupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [recentPickerWikis, setRecentPickerWikis] = useState<WikiSummary[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let unlistenPicker: (() => void) | undefined;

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

    void listenToOpenRecentWikisPicker((wikis) => {
      if (!cancelled) {
        setRecentPickerWikis(wikis);
      }
    }).then((unlisten) => {
      unlistenPicker = unlisten;
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
      unlistenPicker?.();
    };
  }, []);

  useEffect(() => {
    if (recentPickerWikis === null) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setRecentPickerWikis(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [recentPickerWikis]);

  async function runTransition(factory: () => Promise<StartupState>) {
    setError(null);
    setIsMutating(true);
    try {
      const nextState = await factory();
      setStartupState(nextState);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setIsMutating(false);
    }
  }

  const recentPickerModal = (
    <RecentWikisPickerModal
      isMutating={isMutating}
      onClose={() => setRecentPickerWikis(null)}
      onPick={(id) => {
        void runTransition(async () => {
          setRecentPickerWikis(null);
          return openRecentWiki(id);
        });
      }}
      wikis={recentPickerWikis}
    />
  );

  if (error) {
    return (
      <>
        <main className="grid min-h-screen place-items-center p-4 md:p-8">
          <section className="w-full max-w-xl rounded-3xl border border-[color:var(--lf-hair-strong)] bg-[color:color-mix(in_srgb,var(--lf-bg-elev)_92%,transparent)] p-8 shadow-2xl">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-[color:var(--lf-accent-ink)]">Error</p>
            <h1 className="m-0 text-4xl leading-none text-[color:var(--lf-ink)] md:text-5xl [font-family:var(--lf-font-display)]">
              Could not open the workspace
            </h1>
            <p className="mt-4 leading-relaxed text-[color:var(--lf-ink-3)]">{error}</p>
          </section>
        </main>
        {recentPickerModal}
      </>
    );
  }

  if (!startupState) {
    return (
      <>
        <main className="grid min-h-screen place-items-center p-4 md:p-8">
          <section className="w-full max-w-xl rounded-3xl border border-[color:var(--lf-hair-strong)] bg-[color:color-mix(in_srgb,var(--lf-bg-elev)_92%,transparent)] p-8 shadow-2xl">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-[color:var(--lf-accent-ink)]">Starting</p>
            <h1 className="m-0 text-4xl leading-none text-[color:var(--lf-ink)] md:text-5xl [font-family:var(--lf-font-display)]">
              Preparing your workspace
            </h1>
            <p className="mt-4 leading-relaxed text-[color:var(--lf-ink-3)]">
              Loading wiki metadata and selecting the active folder.
            </p>
          </section>
        </main>
        {recentPickerModal}
      </>
    );
  }

  if (startupState.platform === "desktop" && startupState.onboarding) {
    return (
      <>
        <main className="grid min-h-screen place-items-center p-4 md:p-8">
          <section className="grid w-full max-w-6xl overflow-hidden rounded-3xl border border-[color:var(--lf-hair-strong)] bg-[color:color-mix(in_srgb,var(--lf-bg-elev)_92%,transparent)] shadow-2xl md:grid-cols-[1.2fr_0.8fr]">
            <div className="bg-[linear-gradient(160deg,rgb(255_255_255_/_0.9),rgb(244_243_238_/_0.84)),repeating-linear-gradient(-45deg,rgb(15_14_12_/_0.03),rgb(15_14_12_/_0.03)_14px,transparent_14px,transparent_28px)] p-6 md:p-12">
              <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-[color:var(--lf-accent-ink)]">Desktop</p>
              <h1 className="m-0 text-4xl leading-none text-[color:var(--lf-ink)] md:text-5xl [font-family:var(--lf-font-display)]">
                Open a wiki folder
              </h1>
              <p className="mt-4 leading-relaxed text-[color:var(--lf-ink-3)]">
                Choose an existing TiddlyWiki folder or any empty folder to provision a new wiki in
                place.
              </p>
              <Button
                className="mt-6 rounded-full border-0 bg-[color:var(--lf-accent)] px-6 py-3 text-sm text-white shadow-[0_14px_28px_rgb(24_90_64_/_0.22)] transition-all duration-150 hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60"
                disabled={isMutating}
                onClick={() => {
                  void runTransition(() => openDesktopWiki());
                }}
                type="button"
              >
                Open Wiki…
              </Button>
            </div>
            <section className="border-t border-[color:var(--lf-hair)] bg-[color:color-mix(in_srgb,var(--lf-bg-elev)_86%,transparent)] p-6 md:border-l md:border-t-0 md:p-8" aria-label="Recent wikis">
              <h2 className="mb-4 text-lg text-[color:var(--lf-ink)] [font-family:var(--lf-font-display)]">Recent Wikis</h2>
              {startupState.recentWikis.length === 0 ? (
                <p className="leading-relaxed text-[color:var(--lf-ink-3)]">No recent folders yet.</p>
              ) : (
                <ul className="m-0 list-none space-y-3 p-0">
                  {startupState.recentWikis.map((wiki) => (
                    <li key={wiki.id}>
                      <Button
                        className="grid w-full gap-1 rounded-2xl border border-[color:var(--lf-hair-strong)] bg-[color:color-mix(in_srgb,var(--lf-bg-sunk)_84%,transparent)] px-4 py-4 text-left text-sm text-[color:var(--lf-ink)] shadow-none"
                        disabled={isMutating}
                        onClick={() => {
                          void runTransition(() => openRecentWiki(wiki.id));
                        }}
                        type="button"
                      >
                        <span>{wiki.displayName}</span>
                        <code className="block text-xs text-[color:var(--lf-ink-3)]">{wiki.rootPath}</code>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </section>
        </main>
        {recentPickerModal}
      </>
    );
  }

  const currentWiki = startupState.currentWiki;
  if (!currentWiki) {
    return recentPickerModal;
  }

  return (
    <>
      <main className="grid min-h-screen">
        <Wiki wikiId={currentWiki.id} />
      </main>
      {recentPickerModal}
    </>
  );
}

type RecentWikisPickerModalProps = {
  wikis: WikiSummary[] | null;
  onClose: () => void;
  onPick: (id: string) => void;
  isMutating: boolean;
};

function RecentWikisPickerModal({
  wikis,
  onClose,
  onPick,
  isMutating,
}: RecentWikisPickerModalProps) {
  if (wikis === null) {
    return null;
  }

  return (
    <div
      aria-labelledby="recent-wikis-picker-title"
      aria-modal="true"
      className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div className="w-full max-w-2xl rounded-3xl border border-[color:var(--lf-hair-strong)] bg-[color:color-mix(in_srgb,var(--lf-bg-elev)_92%,transparent)] p-6 shadow-2xl" role="dialog">
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 className="mb-0 text-lg text-[color:var(--lf-ink)] [font-family:var(--lf-font-display)]" id="recent-wikis-picker-title">
            Recent wikis
          </h2>
          <Button
            aria-label="Close"
            className="size-9 rounded-full border-0 p-0 text-xl text-[color:var(--lf-ink-3)]"
            onClick={onClose}
            type="button"
            variant="ghost"
          >
            ×
          </Button>
        </header>
        {wikis.length === 0 ? (
          <p className="leading-relaxed text-[color:var(--lf-ink-3)]">No recent folders yet.</p>
        ) : (
          <ul className="m-0 list-none space-y-3 p-0">
            {wikis.map((wiki) => (
              <li key={wiki.id}>
                <Button
                  className={cn(
                    "grid w-full gap-1 rounded-2xl border border-[color:var(--lf-hair-strong)]",
                    "bg-[color:color-mix(in_srgb,var(--lf-bg-sunk)_84%,transparent)] px-4 py-4 text-left text-sm text-[color:var(--lf-ink)] shadow-none",
                  )}
                  disabled={isMutating}
                  onClick={() => onPick(wiki.id)}
                  type="button"
                >
                  <span>{wiki.displayName}</span>
                  <code className="block text-xs text-[color:var(--lf-ink-3)]">{wiki.rootPath}</code>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <footer className="mt-5 flex justify-end">
          <Button className="rounded-full px-4 py-2 text-sm text-[color:var(--lf-ink-3)]" onClick={onClose} type="button" variant="ghost">
            Cancel
          </Button>
        </footer>
      </div>
    </div>
  );
}

export default App;
