import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { NOTICE_EVENT, NOTICE_MS, type Notice } from "../lib/notice";
import { Button } from "./ui/button";

/** The live region is always there, because screen readers miss a region that arrives with its text. */
const NoticeRegion = () => {
  const [notice, setNotice] = useState<Notice | null>(null);
  // The time does not run while the pointer or the focus is on the notice.
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const show = (event: Event) => {
      setNotice((event as CustomEvent<Notice>).detail);
      setHeld(false);
    };
    window.addEventListener(NOTICE_EVENT, show);
    return () => window.removeEventListener(NOTICE_EVENT, show);
  }, []);

  useEffect(() => {
    if (!notice || held) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice, held]);

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-[1000] flex justify-center"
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
          {notice.action && (
            <Button
              className="shrink-0 pointer-coarse:min-h-[44px]"
              onClick={() => {
                setNotice(null);
                setHeld(false);
                notice.action?.run();
              }}
            >
              {notice.action.label}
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
