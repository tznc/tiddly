import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { cn } from "./lib/utils";
import { Toaster } from "./components/sonner";
import { Button } from "./wiki/plugins/components/ui/button";
import Wiki from "./Wiki";
import {
  getSharedAppState,
  openDesktopPath,
  openRecentWiki,
  pickFolder,
  type SharedAppState,
  WikiSummary,
} from "./lib/api";

function App() {
  const [sharedAppState, setSharedAppState] = useState<SharedAppState | null>(
    null,
  );
  const [wikiRebuildVersion, setWikiRebuildVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [unlistens, setUnlistens] = useState<(() => void)[]>([]);
  // Set by the native "Recent Wikis" menu item. Null keeps the picker closed.
  const [recentPickerWikis, setRecentPickerWikis] = useState<
    WikiSummary[] | null
  >(null);
  const startup = async () => {
    // fetch app initial state
    const state = await getSharedAppState();
    setSharedAppState(state);

    const toUnlisten = await Promise.all([
      listen("app-state-changed", (event) => {
        setSharedAppState(event.payload as SharedAppState);
      }),
      listen<WikiSummary[]>("open-recent-wikis", (event) => {
        setRecentPickerWikis(event.payload);
      }),
    ]);
    setUnlistens(toUnlisten);
  };

  useEffect(() => {
    startup();
    return () => {
      unlistens.forEach((unlisten) => unlisten?.());
    };
  }, []);

  useEffect(() => {
    if (!import.meta.hot) return;
    const onRebuilt = () => {
      setWikiRebuildVersion((version) => version + 1);
    };
    import.meta.hot.on("tiddlywiki:rebuilt", onRebuilt);
    return () => {
      import.meta.hot?.off("tiddlywiki:rebuilt", onRebuilt);
    };
  }, []);


  async function runTransition(factory: () => Promise<SharedAppState>) {
    setError(null);
    setIsMutating(true);
    try {
      const nextState = await factory();
      setSharedAppState(nextState);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setIsMutating(false);
    }
  }

  const recentPickerModal = (
    <RecentWikisPickerModal
      onClose={() => setRecentPickerWikis(null)}
      isMutating={isMutating}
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
          <section className="w-full max-w-xl rounded-3xl border border-[color:rgba(15,14,12,0.12)] bg-[color:color-mix(in_srgb,#ffffff_92%,transparent)] p-8 shadow-2xl">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-[color:#185a40]">
              Error
            </p>
            <h1 className="m-0 text-4xl leading-none text-[color:#1a1916] md:text-5xl">
              Could not open the workspace
            </h1>
            <p className="mt-4 leading-relaxed text-[color:#6a6760]">{error}</p>
          </section>
        </main>
        {recentPickerModal}
      </>
    );
  }

  if (!sharedAppState) {
    return (
      <>
        <main className="grid min-h-screen place-items-center p-4 md:p-8">
          <section className="w-full max-w-xl rounded-3xl border border-[color:rgba(15,14,12,0.12)] bg-[color:color-mix(in_srgb,#ffffff_92%,transparent)] p-8 shadow-2xl">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-[color:#185a40]">
              Starting
            </p>
            <h1 className="m-0 text-4xl leading-none text-[color:#1a1916] md:text-5xl">
              Preparing your workspace
            </h1>
            <p className="mt-4 leading-relaxed text-[color:#6a6760]">
              Loading wiki metadata and selecting the active folder.
            </p>
          </section>
        </main>
        {recentPickerModal}
      </>
    );
  }

  if (sharedAppState.platform === "desktop" && sharedAppState.onboarding) {
    return (
      <>
        <main className="grid min-h-screen place-items-center p-4 md:p-8">
          <section className="grid w-full max-w-6xl overflow-hidden rounded-3xl border border-[color:rgba(15,14,12,0.12)] bg-[color:color-mix(in_srgb,#ffffff_92%,transparent)] shadow-2xl md:grid-cols-[1.2fr_0.8fr]">
            <div className="bg-[linear-gradient(160deg,rgb(255_255_255_/_0.9),rgb(244_243_238_/_0.84)),repeating-linear-gradient(-45deg,rgb(15_14_12_/_0.03),rgb(15_14_12_/_0.03)_14px,transparent_14px,transparent_28px)] p-6 md:p-12">
              <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-[color:#185a40]">
                Desktop
              </p>
              <h1 className="m-0 text-4xl leading-none text-[color:#1a1916] md:text-5xl">
                Open a wiki folder
              </h1>
              <p className="mt-4 leading-relaxed text-[color:#6a6760]">
                Choose an existing TiddlyWiki folder or any empty folder to
                provision a new wiki in place.
              </p>
              <Button
                className="mt-6 rounded-full border-0 bg-[color:#1f6f4f] px-6 py-3 text-sm text-white shadow-[0_14px_28px_rgb(24_90_64_/_0.22)] transition-all duration-150 hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60"
                disabled={isMutating}
                onClick={async () => {
                  const path = await pickFolder();
                  if (!path) return;
                  void runTransition(() => openDesktopPath(path));
                }}
                type="button"
              >
                Open Wiki…
              </Button>
            </div>
            <section
              className="border-t border-[color:rgba(15,14,12,0.07)] bg-[color:color-mix(in_srgb,#ffffff_86%,transparent)] p-6 md:border-l md:border-t-0 md:p-8"
              aria-label="Recent wikis"
            >
              <h2 className="mb-4 text-lg text-[color:#1a1916]">
                Recent Wikis
              </h2>
              {sharedAppState.recentWikis.length === 0 ? (
                <p className="leading-relaxed text-[color:#6a6760]">
                  No recent folders yet.
                </p>
              ) : (
                <ul className="m-0 list-none space-y-3 p-0">
                  {sharedAppState.recentWikis.map((wiki) => (
                    <li key={wiki.id}>
                      <Button
                        className="grid w-full gap-1 rounded-2xl border border-[color:rgba(15,14,12,0.12)] bg-[color:color-mix(in_srgb,#f4f3ee_84%,transparent)] px-4 py-4 text-left text-sm text-[color:#1a1916] shadow-none"
                        disabled={isMutating}
                        onClick={() => {
                          void runTransition(() => openRecentWiki(wiki.id));
                        }}
                        type="button"
                      >
                        <span>{wiki.displayName}</span>
                        <code className="block text-xs text-[color:#6a6760]">
                          {wiki.rootPath}
                        </code>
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

  const currentWiki = sharedAppState.currentWiki;
  if (!currentWiki) {
    return recentPickerModal;
  }

  return (
    <>
      <main className="relative grid min-h-screen">
        <Wiki key={`${currentWiki.id}:${wikiRebuildVersion}`} wikiId={currentWiki.id} />
      </main>
      <Toaster />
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
      <div
        className="w-full max-w-2xl rounded-3xl border border-[color:rgba(15,14,12,0.12)] bg-[color:color-mix(in_srgb,#ffffff_92%,transparent)] p-6 shadow-2xl"
        role="dialog"
      >
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2
            className="mb-0 text-lg text-[color:#1a1916]"
            id="recent-wikis-picker-title"
          >
            Recent wikis
          </h2>
          <Button
            aria-label="Close"
            className="size-9 rounded-full border-0 p-0 text-xl text-[color:#6a6760]"
            onClick={onClose}
            type="button"
            variant="ghost"
          >
            ×
          </Button>
        </header>
        {wikis.length === 0 ? (
          <p className="leading-relaxed text-[color:#6a6760]">
            No recent folders yet.
          </p>
        ) : (
          <ul className="m-0 list-none space-y-3 p-0">
            {wikis.map((wiki) => (
              <li key={wiki.id}>
                <Button
                  className={cn(
                    "grid w-full gap-1 rounded-2xl border border-[color:rgba(15,14,12,0.12)]",
                    "bg-[color:color-mix(in_srgb,#f4f3ee_84%,transparent)] px-4 py-4 text-left text-sm text-[color:#1a1916] shadow-none"
                  )}
                  disabled={isMutating}
                  onClick={() => onPick(wiki.id)}
                  type="button"
                >
                  <span>{wiki.displayName}</span>
                  <code className="block text-xs text-[color:#6a6760]">
                    {wiki.rootPath}
                  </code>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <footer className="mt-5 flex justify-end">
          <Button
            className="rounded-full px-4 py-2 text-sm text-[color:#6a6760]"
            onClick={onClose}
            type="button"
            variant="ghost"
          >
            Cancel
          </Button>
        </footer>
      </div>
    </div>
  );
}

export default App;
