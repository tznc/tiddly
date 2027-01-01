import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  LEAVING_EVENT,
  NOTICE_EVENT,
  NOTICE_MS,
  type Notice,
  notSaved,
  UNSAVED_EVENT,
  type Unsaved,
} from "../lib/notice";
import { Button } from "./ui/button";

/** The shell says this one itself. */
const FOLDER_GONE = /^Cannot (find|read) the wiki folder/;

/** Stays until every change is saved. Closed, it shows again only for another note or reason. */
const useUnsavedNotice = (): Notice | null => {
  const [unsaved, setUnsaved] = useState<Unsaved>([]);
  const [closed, setClosed] = useState<string[]>([]);

  useEffect(() => {
    const onUnsaved = (event: Event) => {
      const all = (event as CustomEvent<Unsaved>).detail;
      const failed = all.filter(([, reason]) => !FOLDER_GONE.test(reason));
      setUnsaved(failed);
      setClosed((known) => known.filter((item) => failed.flat().includes(item)));
    };
    window.addEventListener(UNSAVED_EVENT, onUnsaved);
    return () => window.removeEventListener(UNSAVED_EVENT, onUnsaved);
  }, []);

  const news = unsaved.find((failed) => failed.some((item) => !closed.includes(item)));
  if (!news) return null;
  return {
    text: `${notSaved(news[1])} Retrying…`,
    action: { label: "Close", run: () => setClosed(unsaved.flat()) },
  };
};

const useLeavingNotice = (): Notice | null => {
  const [leaving, setLeaving] = useState<Notice | null>(null);

  useEffect(() => {
    const show = (event: Event) => setLeaving((event as CustomEvent<Notice | null>).detail);
    window.addEventListener(LEAVING_EVENT, show);
    return () => window.removeEventListener(LEAVING_EVENT, show);
  }, []);

  return leaving;
};

/** The live region is always there, because screen readers miss a region that arrives with its text. */
const NoticeRegion = () => {
  const [passing, setNotice] = useState<Notice | null>(null);
  const unsaved = useUnsavedNotice();
  const leaving = useLeavingNotice();
  const notice = leaving ?? passing ?? unsaved;
  // The time does not run while the pointer or the focus is on the notice.
  const [held, setHeld] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const goBack = () => {
    cameFrom.current?.focus();
    cameFrom.current = null;
  };

  useEffect(() => {
    const show = (event: Event) => {
      setNotice((event as CustomEvent<Notice>).detail);
      setHeld(false);
    };
    window.addEventListener(NOTICE_EVENT, show);
    return () => window.removeEventListener(NOTICE_EVENT, show);
  }, []);

  useEffect(() => {
    if (!passing || held) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [passing, held]);

  useEffect(() => {
    const onPointer = () => setByKeyboard(false);
    const onKey = (event: KeyboardEvent) => {
      setByKeyboard(true);
      if (event.key !== "F8" || !button.current || document.activeElement === button.current) return;
      event.preventDefault();
      cameFrom.current = document.activeElement as HTMLElement | null;
      button.current.focus();
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-[1001] flex justify-center"
      style={{ bottom: notice?.bottom }}
    >
      {notice && (
        <div
          className="pointer-events-auto flex min-w-0 items-center gap-3 rounded-md border border-border bg-popover py-2 pr-2 pl-3 text-sm text-popover-foreground shadow-lg"
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">{notice.text}</span>
          {notice.cancel && (
            <Button variant="ghost" className="shrink-0 pointer-coarse:min-h-[44px]" onClick={notice.cancel}>
              Cancel
            </Button>
          )}
          {notice.action && (
            <Button
              ref={button}
              aria-keyshortcuts="F8"
              className="shrink-0 pointer-coarse:min-h-[44px]"
              onKeyDown={(event) => {
                if (event.key === "Escape") goBack();
              }}
              onClick={() => {
                goBack();
                setNotice(null);
                setHeld(false);
                notice.action?.run();
              }}
            >
              {notice.action.label}
              {byKeyboard && (
                <kbd aria-hidden="true" className="font-sans text-xs opacity-70">
                  F8
                </kbd>
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

/** Draws the notices of `showNotice`. The shell calls this once. */
export const installNotice = () => {
  createRoot(document.body.appendChild(document.createElement("div"))).render(<NoticeRegion />);
};
