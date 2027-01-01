import { LoaderCircleIcon } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { focusWiki } from "./lib/focus-wiki";
import { cn } from "./lib/utils";
import { type StartStep, StartProgress } from "./StartProgress";

type Adaptor = { hasStatus: boolean; loadFailed: boolean; openNotesLoaded: boolean; isLoading(): boolean };

type LoadingWindow = Window & {
  $tw?: {
    pageWidgetNode?: unknown;
    syncer?: { syncadaptor?: Adaptor };
  };
};

/** `done` also for a wiki that failed to start: its error must not stay hidden. */
const loadState = (frame: HTMLIFrameElement | null): StartStep | "open-notes" | "done" => {
  const tw = (frame?.contentWindow as LoadingWindow | null | undefined)?.$tw;
  if (frame?.contentDocument?.querySelector(".tc-error-form")) return "done";
  if (!tw) return "page";
  if (!tw.pageWidgetNode) return "boot";
  const adaptor = tw.syncer?.syncadaptor;
  // No cover after a failed load either, so that TiddlyWiki's error shows.
  if (!adaptor || adaptor.loadFailed || (adaptor.hasStatus && !adaptor.isLoading())) return "done";
  return adaptor.openNotesLoaded ? "open-notes" : "notes";
};

/**
 * Covers the wiki until its notes are here. Until then it shows TiddlyWiki's welcome page, and a
 * note that is still on its way looks missing, so a click would start a new one over it. Once the
 * window's own notes are here they can be read, but the wiki takes no input until all are.
 */
export function NotesLoading({ frame }: { frame: RefObject<HTMLIFrameElement> }) {
  const [state, setState] = useState<ReturnType<typeof loadState>>("page");

  useEffect(() => {
    let timer = 0;
    const check = () => {
      const next = loadState(frame.current);
      const isDone = next === "done";
      // `inert` also keeps the keyboard out.
      frame.current?.toggleAttribute("inert", !isDone);
      setState(next);
      if (isDone) {
        window.clearInterval(timer);
        focusWiki(frame.current);
      }
    };
    timer = window.setInterval(check, 100);
    check();
    return () => window.clearInterval(timer);
  }, [frame]);

  if (state === "done") return null;
  return (
    <div
      role="status"
      aria-label="Loading notes"
      data-tauri-drag-region
      className={cn(
        "absolute flex items-center justify-center gap-2 bg-background text-sm text-muted-foreground",
        state === "open-notes"
          ? "bottom-3 left-1/2 -translate-x-1/2 rounded-full border px-3 py-1.5 shadow-md"
          : "inset-0 p-8 text-center",
      )}
    >
      {state === "open-notes" ? (
        <>
          <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
          Loading notes…
        </>
      ) : (
        <StartProgress step={state} />
      )}
    </div>
  );
}
