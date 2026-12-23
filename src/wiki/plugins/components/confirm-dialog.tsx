import { createRoot, type Root } from "react-dom/client";

import { CONFIRM_EVENT, type ConfirmEvent, type ConfirmRequest } from "../lib/confirm";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

/** At least 44px high on a phone. */
const BUTTON = "justify-center max-sm:min-h-[44px] pointer-coarse:min-h-[44px]";

interface ConfirmDialogProps {
  request: ConfirmRequest;
  onAnswer: (confirmed: boolean) => void;
  onClosed: () => void;
}

/** Cancel comes first, so the dialog gives it the focus. */
const ConfirmDialog = ({ request, onAnswer, onClosed }: ConfirmDialogProps) => (
  <Dialog open onOpenChange={() => onAnswer(false)}>
    <DialogContent
      role="alertdialog"
      className="sm:max-w-md"
      // The second click of a double click lands beside the dialog and must not close it.
      onInteractOutside={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onClosed();
      }}
    >
      <DialogHeader>
        <DialogTitle className="line-clamp-4 leading-snug [overflow-wrap:anywhere]">{request.title}</DialogTitle>
        <DialogDescription>{request.text}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button className={BUTTON} onClick={() => onAnswer(false)}>
          Cancel
        </Button>
        <Button variant="destructive" className={BUTTON} onClick={() => onAnswer(true)}>
          {request.action}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

/** Draws the dialog for `confirmInWiki`, one at a time. The shell calls this once. */
export const installConfirmDialog = () => {
  let root: Root | null = null;
  let open = false;
  // With Cmd+K the command palette opened over the dialog, and closing both left the page dead to clicks.
  document.body.addEventListener("keydown", (event) => {
    if (open) event.stopPropagation();
  });
  window.addEventListener(CONFIRM_EVENT, (event) => {
    if (open) return;
    open = true;
    event.preventDefault();
    const { request, answer } = (event as ConfirmEvent).detail;
    const opener = document.activeElement;
    root ??= createRoot(document.body.appendChild(document.createElement("div")));
    root.render(
      <ConfirmDialog
        request={request}
        onAnswer={(confirmed) => {
          open = false;
          root?.render(null);
          answer(confirmed);
        }}
        onClosed={() => opener instanceof HTMLElement && opener.focus()}
      />,
    );
  });
};
