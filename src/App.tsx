import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "./lib/utils";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./components/dialog";
import { Toaster } from "./components/sonner";
import { Button } from "./wiki/plugins/components/ui/button";
import { openNotes } from "./NoteLinks";
import { ShareDialog } from "./ShareDialog";
import { StartProgress } from "./StartProgress";
import Wiki from "./Wiki";
import { useWikiDeepLinks, type WikiLink } from "./deep-link";
import {
  getSharedAppState,
  type Leave,
  leaveWindow,
  openDesktopPath,
  openNoteWindow,
  openRecentWiki,
  openSyncedWiki,
  switchWiki,
  pickFolder,
  type SharedAppState,
  stayInWindow,
  WikiSummary,
} from "./lib/api";
import { choseToStay, leaveWiki } from "./lib/leave-wiki";
import { forgetUnsaved, unsavedToast } from "./wiki/bridge";
import { onWikiMessage } from "./wiki/plugins/lib/messages";
import { listenInWindow } from "./lib/listen-in-window";

/** Under the macOS title bar, screens scroll below it instead of behind the window buttons. */
const SHELL_SCREEN = cn(
  "grid min-h-screen place-items-center p-4 md:p-8",
  "in-[.overlay-title-bar]:mt-(--title-bar-height)",
  "in-[.overlay-title-bar]:h-[calc(100vh-var(--title-bar-height))]",
  "in-[.overlay-title-bar]:min-h-0 in-[.overlay-title-bar]:overflow-y-auto",
);

function App() {
  const [sharedAppState, setSharedAppState] = useState<SharedAppState | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [wikiRebuildVersion, setWikiRebuildVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  // Set by the native "Recent Wikis" menu item. Null keeps the picker closed.
  const [recentPickerWikis, setRecentPickerWikis] = useState<WikiSummary[] | null>(null);
  // The event listeners outlive the render that added them.
  const latestTransition = useRef(runTransition);
  const loadState = async () => {
    setError(null);
    try {
      setSharedAppState(await getSharedAppState());
    } catch (reason) {
      setError(String(reason));
    }
  };
  const startup = async () => {
    await loadState();

    return Promise.all([
      listenInWindow<SharedAppState>("app-state-changed", (event) => setSharedAppState(event.payload)),
      listenInWindow<string>("open-folder", (event) => {
        void latestTransition.current(() => openDesktopPath(event.payload));
      }),
      listenInWindow<Leave>("leave-window", (event) => void saveAndLeave(event.payload)),
      listenInWindow<WikiSummary[]>("open-recent-wikis", (event) => setRecentPickerWikis(event.payload)),
    ]);
  };

  useEffect(() => {
    const listening = startup();
    return () => void listening.then((unlistens) => unlistens.forEach((unlisten) => unlisten()));
  }, []);

  // "Open in app" on the tiddly.app dashboard, and permalinks.
  useWikiDeepLinks(openWiki);

  async function openWiki({ id, isSynced, hash }: WikiLink) {
    if (window.__TIDDLY_NOTE__ !== undefined) return;
    try {
      const next = await leaveWiki(iframeRef.current, () => (isSynced ? openSyncedWiki(id) : switchWiki(id)));
      flushSync(() => setSharedAppState(next));
      openNotes(hash);
    } catch (reason) {
      if (!choseToStay(reason)) toast.error(String(reason));
    }
  }

  useEffect(
    () =>
      onWikiMessage(({ type, title, id }) => {
        if (type === "tiddly:close-window") void saveAndLeave("close");
        // A cloud wiki picked in Settings > Account. On the web, BrowserWikisHost opens it.
        if (type === "tiddly:open-wiki" && typeof id === "string" && import.meta.env.MODE !== "web") {
          void openWiki({ id, isSynced: true, hash: "" });
        }
        if (type !== "tiddly:open-note-window" || typeof title !== "string") return;
        // The new window reads the note from the wiki's folder, so the last edits go there first.
        const open = () => openNoteWindow(title);
        leaveWiki(iframeRef.current, open, { keepsFrame: true }).catch((reason) => toast.error(String(reason)));
      }),
    [],
  );

  useEffect(() => {
    if (!import.meta.hot) return;
    const onRebuilt = () => {
      setWikiRebuildVersion((version) => version + 1);
    };
    import.meta.hot.on("tiddlywiki:rebuilt", onRebuilt);
    return () => {
      import.meta.hot?.off?.("tiddlywiki:rebuilt", onRebuilt);
    };
  }, []);

  async function saveAndLeave(leave: Leave) {
    try {
      // Rust closes the window after 5 seconds, unless the page says that it stays.
      const beforeAsk = () => {
        setRecentPickerWikis(null); // It would cover the question, which the wiki draws.
        void stayInWindow();
      };
      await leaveWiki(iframeRef.current, () => leaveWindow(leave), { beforeAsk });
    } catch (reason) {
      if (choseToStay(reason)) return;
      void stayInWindow();
      toast.error(String(reason).replace(/^Error: /, ""), {
        // The same notice as for a failed save, so there is one.
        id: unsavedToast(),
        description: undefined,
        duration: Number.POSITIVE_INFINITY,
        action: { label: leave === "close" ? "Close anyway" : "Reload anyway", onClick: () => void leaveWindow(leave) },
        cancel: { label: "Cancel", onClick: forgetUnsaved },
      });
    }
  }

  async function runTransition(factory: () => Promise<SharedAppState>) {
    setRecentPickerWikis(null); // It would cover the wiki's question about unsaved edits.
    setError(null);
    setIsMutating(true);
    try {
      const nextState = await leaveWiki(iframeRef.current, factory);
      setSharedAppState(nextState);
    } catch (reason) {
      if (choseToStay(reason)) return;
      if (sharedAppState?.currentWiki) toast.error(String(reason));
      else setError(String(reason));
    } finally {
      setIsMutating(false);
    }
  }

  latestTransition.current = runTransition;

  const recentPickerModal = (
    <RecentWikisPickerModal
      onClose={() => setRecentPickerWikis(null)}
      isMutating={isMutating}
      onPick={(id) => {
        void runTransition(() => openRecentWiki(id));
      }}
      wikis={recentPickerWikis}
    />
  );

  if (error) {
    return (
      <>
        <main className={SHELL_SCREEN}>
          <section className="w-full max-w-xl rounded-3xl border border-border bg-card p-8 shadow-2xl">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-primary">Error</p>
            <h1 className="m-0 text-4xl leading-none text-foreground md:text-5xl">Could not open the workspace</h1>
            <p className="mt-4 leading-relaxed text-muted-foreground">{error}</p>
            <Button className="mt-6" onClick={() => void loadState()} type="button">
              Try again
            </Button>
          </section>
        </main>
        {recentPickerModal}
      </>
    );
  }

  if (!sharedAppState) {
    return (
      <>
        <main className={SHELL_SCREEN}>
          <section className="w-full max-w-xl rounded-3xl border border-border bg-card p-8 shadow-2xl">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-primary">Starting</p>
            <h1 className="m-0 text-4xl leading-none text-foreground md:text-5xl">Preparing your workspace</h1>
            <div className="mt-6">
              <StartProgress step="workspace" />
            </div>
          </section>
        </main>
        {recentPickerModal}
      </>
    );
  }

  if (sharedAppState.platform === "desktop" && sharedAppState.onboarding) {
    return (
      <>
        <main className={SHELL_SCREEN}>
          <section className="grid w-full max-w-6xl overflow-hidden rounded-3xl border border-border bg-card shadow-2xl md:grid-cols-[1.2fr_0.8fr]">
            <div className="bg-secondary p-6 md:p-12">
              <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-primary">Desktop</p>
              <h1 className="m-0 text-4xl leading-none text-foreground md:text-5xl">Open a wiki folder</h1>
              <p className="mt-4 leading-relaxed text-muted-foreground">
                Choose an existing TiddlyWiki folder or any empty folder to provision a new wiki in place.
              </p>
              {sharedAppState.startupError && (
                <p role="alert" className="mt-4 text-sm leading-relaxed break-all text-destructive">
                  {sharedAppState.startupError}
                </p>
              )}
              <Button
                className="mt-6 rounded-full border-0 bg-primary px-6 py-3 text-sm text-primary-foreground shadow-lg transition-all duration-150 hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60"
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
              className="border-t border-border bg-card p-6 md:border-l md:border-t-0 md:p-8"
              aria-label="Recent wikis"
            >
              <h2 className="mb-4 text-lg text-foreground">Recent Wikis</h2>
              {sharedAppState.recentWikis.length === 0 ? (
                <p className="leading-relaxed text-muted-foreground">No recent folders yet.</p>
              ) : (
                <ul className="m-0 list-none space-y-3 p-0">
                  {sharedAppState.recentWikis.map((wiki) => (
                    <li key={wiki.id}>
                      <Button
                        className="grid w-full justify-between gap-1 rounded-2xl border border-border bg-secondary px-4 py-4 text-left text-sm text-foreground shadow-none"
                        disabled={isMutating}
                        onClick={() => {
                          void runTransition(() => openRecentWiki(wiki.id));
                        }}
                        type="button"
                      >
                        <span>{wiki.displayName}</span>
                        <code className="block text-xs text-muted-foreground">{wiki.rootPath}</code>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </section>
        </main>
        {recentPickerModal}
        <Toaster />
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
        <Wiki key={`${currentWiki.id}:${wikiRebuildVersion}`} wikiId={currentWiki.id} iframeRef={iframeRef} />
      </main>
      {recentPickerModal}
      {window.__TIDDLY_NOTE__ === undefined && <ShareDialog />}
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

/** Holds the keyboard while it is open, so the wiki behind it gets no shortcuts. */
function RecentWikisPickerModal({ wikis, onClose, onPick, isMutating }: RecentWikisPickerModalProps) {
  // Focusing the wiki's frame again does not bring the cursor back to where it was inside.
  const inWiki = useRef<HTMLElement | null>(null);
  const rememberCursor = () => {
    const frame = document.activeElement;
    inWiki.current =
      frame instanceof HTMLIFrameElement ? (frame.contentDocument?.activeElement as HTMLElement | null) : null;
  };
  const restoreCursor = () => {
    // After the frame has the focus back. A question that the wiki shows by then keeps the focus.
    window.setTimeout(() => {
      const element = inWiki.current;
      if (element?.ownerDocument.activeElement === element?.ownerDocument.body) element?.focus({ preventScroll: true });
    });
  };
  const focusFirstWiki = (event: Event) => {
    rememberCursor();
    const first = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("li button");
    if (!first) return;
    event.preventDefault();
    first.focus();
  };
  const moveWithKeys = (event: KeyboardEvent<HTMLUListElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[next]?.focus();
  };
  return (
    <Dialog open={wikis !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        className="block rounded-3xl border border-border bg-card p-6 text-base shadow-2xl ring-0 sm:max-w-2xl"
        showCloseButton={false}
        onOpenAutoFocus={focusFirstWiki}
        onCloseAutoFocus={restoreCursor}
      >
        <header className="mb-4 flex items-center justify-between gap-3">
          <DialogTitle asChild>
            <h2 className="mb-0 text-lg text-foreground">Recent wikis</h2>
          </DialogTitle>
          <DialogClose asChild>
            <Button
              aria-label="Close"
              size="icon"
              className="rounded-full text-muted-foreground"
              type="button"
              variant="ghost"
            >
              <X aria-hidden />
            </Button>
          </DialogClose>
        </header>
        {wikis?.length === 0 ? (
          <p className="leading-relaxed text-muted-foreground">No recent folders yet.</p>
        ) : (
          <ul className="m-0 list-none space-y-3 p-0" onKeyDown={moveWithKeys}>
            {wikis?.map((wiki) => (
              <li key={wiki.id}>
                <Button
                  className={cn(
                    "grid w-full justify-between gap-1 rounded-2xl border border-border",
                    "bg-secondary px-4 py-4 text-left text-sm text-foreground shadow-none",
                    "focus:border-ring focus:ring-3 focus:ring-ring/50",
                  )}
                  disabled={isMutating}
                  onClick={() => onPick(wiki.id)}
                  type="button"
                >
                  <span>{wiki.displayName}</span>
                  <code className="block text-xs text-muted-foreground">{wiki.rootPath}</code>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <footer className="mt-5 flex justify-end">
          <DialogClose asChild>
            <Button className="rounded-full px-4 py-2 text-sm text-muted-foreground" type="button" variant="ghost">
              Cancel
            </Button>
          </DialogClose>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

export default App;
