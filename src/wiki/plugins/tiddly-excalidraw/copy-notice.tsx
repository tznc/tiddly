import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";

/** A message with an OK button. It stays until dismissed, also after the editor closes. */
const showNotice = (doc: Document, role: "status" | "alert", message: ReactNode): (() => void) => {
  const host = doc.body.appendChild(doc.createElement("div"));
  const root = createRoot(host);
  const dismiss = () => {
    // Not left on the body, from where Tab reaches the wiki behind an open editor.
    if (host.contains(doc.activeElement))
      doc.querySelector<HTMLElement>(".tiddly-excalidraw-overlay .excalidraw-container")?.focus();
    root.unmount();
    host.remove();
  };
  root.render(
    // Above the editor's overlay.
    <Card role={role} className="tiddly-excalidraw-notice fixed inset-x-4 bottom-20 z-[1001] mx-auto max-w-md">
      <CardContent className="flex items-center gap-3 p-3 text-sm [overflow-wrap:anywhere]">
        <p className="m-0 min-w-0 flex-1">{message}</p>
        <Button className="pointer-coarse:min-h-[44px]" onClick={dismiss}>
          OK
        </Button>
      </CardContent>
    </Card>,
  );
  return dismiss;
};

/** Says where the user's drawing went. */
export const showCopyNotice = (doc: Document, title: string, copy: string): void => {
  showNotice(
    doc,
    "status",
    <>
      “{title}” changed elsewhere. Your drawing is saved as “{copy}”, and your next changes go there.
    </>,
  );
};

let dismissExportError: (() => void) | undefined;

/** Says why an export failed. A newer failure takes the place of an older one. */
export const showExportError = (doc: Document, message: string): void => {
  dismissExportError?.();
  dismissExportError = showNotice(doc, "alert", message);
};
