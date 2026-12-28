import { LoaderCircleIcon } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";

type LoadingWindow = Window & {
  $tw?: {
    pageWidgetNode?: unknown;
    syncer?: { syncadaptor?: { hasStatus: boolean; loadFailed: boolean; isLoading(): boolean } };
  };
};

/** Also true for a wiki that failed to start: its error must not stay hidden. */
const hasLoaded = (frame: HTMLIFrameElement | null) => {
  const tw = (frame?.contentWindow as LoadingWindow | null | undefined)?.$tw;
  if (frame?.contentDocument?.querySelector(".tc-error-form")) return true;
  if (!tw?.pageWidgetNode) return false;
  const adaptor = tw.syncer?.syncadaptor;
  // No cover after a failed load either, so that TiddlyWiki's error shows.
  return !adaptor || adaptor.loadFailed || (adaptor.hasStatus && !adaptor.isLoading());
};

/**
 * Covers the wiki until its notes are here. Until then it shows TiddlyWiki's welcome page, and a
 * note that is still on its way looks missing, so a click would start a new one over it.
 */
export function NotesLoading({ frame }: { frame: RefObject<HTMLIFrameElement> }) {
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let timer = 0;
    const check = () => {
      const isDone = hasLoaded(frame.current);
      // `inert` also keeps the keyboard out.
      frame.current?.toggleAttribute("inert", !isDone);
      setIsLoading(!isDone);
      if (isDone) window.clearInterval(timer);
    };
    timer = window.setInterval(check, 100);
    check();
    return () => window.clearInterval(timer);
  }, [frame]);

  if (!isLoading) return null;
  return (
    <div
      role="status"
      aria-label="Loading notes"
      data-tauri-drag-region
      className="absolute inset-0 flex items-center justify-center gap-2 bg-background text-sm text-muted-foreground"
    >
      <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
      Loading notes…
    </div>
  );
}
