/** A reference in a note opens at its place in the pane. */
import { parseRef } from "./page-ref";

export const installRefClicks = (doc: Document, hasView: () => boolean, open: (href: string) => void): void => {
  let editing = false;
  // Asked on mousedown: by the time of the click, the editor has taken the focus.
  doc.addEventListener(
    "mousedown",
    (event) => {
      const editor = (event.target as Element | null)?.closest?.("[contenteditable=true]");
      editing = Boolean(editor?.contains(doc.activeElement));
    },
    true,
  );
  doc.addEventListener(
    "click",
    (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
      const href = link?.getAttribute("href") ?? "";
      const editor = link?.closest<HTMLElement>("[contenteditable=true]");
      // While the note is being edited, a click places the caret.
      if (!parseRef(href) || !hasView() || (editor && editing)) return;
      event.preventDefault();
      event.stopPropagation();
      // The click was not the start of an edit, so the next one on a reference opens it too.
      if (editor?.contains(doc.activeElement)) (doc.activeElement as HTMLElement).blur();
      open(href);
    },
    true,
  );
};
