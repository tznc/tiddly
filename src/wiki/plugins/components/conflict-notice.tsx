import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ORG_CONFLICT_EVENT, type OrgConflict } from "../lib/org-conflict";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Textarea } from "./ui/textarea";

/** At least 44px high on a phone. */
const BUTTON = "justify-center max-sm:min-h-[44px] pointer-coarse:min-h-[44px]";

const ConflictNotice = ({ conflict, onClose }: { conflict: OrgConflict; onClose: () => void }) => {
  const [shown, setShown] = useState(false);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent role="alertdialog" className="sm:max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="leading-snug [overflow-wrap:anywhere]">
            “{conflict.title}” was changed outside Tiddly
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            The note now shows that change. Your version was not lost: it is saved in a copy named {conflict.file}, next
            to the note’s file.
          </DialogDescription>
        </DialogHeader>
        {shown && (
          <Textarea
            autoFocus
            readOnly
            aria-label="Your copy"
            value={conflict.text}
            className="mt-4 max-h-[40vh] min-w-0 font-mono"
          />
        )}
        <DialogFooter>
          <Button variant="ghost" className={BUTTON} onClick={onClose}>
            Close
          </Button>
          {!shown && (
            <Button className={BUTTON} onClick={() => setShown(true)}>
              Open copy
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** Says where the user's version went when a note's file changed during an edit. The shell calls this once. */
export const installConflictNotice = () => {
  let root: Root | null = null;
  const waiting: OrgConflict[] = [];
  const show = () => {
    const conflict = waiting[0];
    root ??= createRoot(document.body.appendChild(document.createElement("div")));
    root.render(
      conflict ? (
        <ConflictNotice
          key={conflict.file}
          conflict={conflict}
          onClose={() => {
            waiting.shift();
            show();
          }}
        />
      ) : null,
    );
  };
  // As for the confirm dialog: a page shortcut must not open something over it.
  document.body.addEventListener("keydown", (event) => {
    if (waiting.length) event.stopPropagation();
  });
  window.addEventListener(ORG_CONFLICT_EVENT, (event) => {
    waiting.push((event as CustomEvent<OrgConflict>).detail);
    if (waiting.length === 1) show();
  });
};
