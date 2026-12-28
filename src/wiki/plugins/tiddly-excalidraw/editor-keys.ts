/** Excalidraw draws its dialogs on the body, outside the overlay, and so do the editor's notices. */
const EDITOR = ".tiddly-excalidraw-overlay, .excalidraw, .tiddly-excalidraw-notice";

/** Excalidraw also listens for these on the document and window, and they run no wiki shortcut. */
const forExcalidraw = ({ key, ctrlKey, metaKey }: KeyboardEvent): boolean =>
  ["Shift", "Control", "Alt", "Meta", "Escape"].includes(key) || (key === "Enter" && !ctrlKey && !metaKey);

const CONTROLS = `:is(${EDITOR}) :is(a[href], button, input, select, textarea, [tabindex])`;

/**
 * Moves the focus to the next control of the editor, its dialogs and notices, and around at
 * the ends. The browser would leave them for the wiki behind, or for the app around the wiki.
 */
const tabWithin = (doc: Document, back: boolean): void => {
  const active = doc.activeElement!;
  const before: HTMLElement[] = [];
  const after: HTMLElement[] = [];
  for (const control of doc.querySelectorAll<HTMLInputElement>(CONTROLS)) {
    // As the browser does, a group of radio buttons is one stop: the checked one.
    const unchecked = control.type === "radio" && !control.checked;
    if (control === active || control.tabIndex < 0) continue;
    if (unchecked && doc.querySelector(`input[name="${control.name}"]:checked`)) continue;
    (active.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING ? after : before).push(control);
  }
  const order = [...after, ...before];
  for (const control of back ? order.reverse() : order) {
    control.focus();
    // A hidden or disabled control does not take it.
    if (doc.activeElement === control) return;
  }
};

/**
 * Takes the keyboard from the wiki behind the editor `overlay`, until the returned function
 * gives it back and moves the focus to `frame`, the note that opened the editor.
 */
export const takeKeyboard = (overlay: HTMLElement, frame: HTMLElement | null): (() => void) => {
  const doc = overlay.ownerDocument;
  const win = doc.defaultView!;
  // A target behind the editor: stopped on the way down, before the note's own key handlers.
  const behind = (event: KeyboardEvent) => {
    const target = event.target as Element;
    if (target === doc.body || target.closest?.(EDITOR)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // The palette and TiddlyWiki listen above the body. Excalidraw has had the key by then.
  const above = (event: KeyboardEvent) => {
    // Not a Tab that Excalidraw used, as in a text or at the ends of a dialog.
    if (event.key === "Tab" && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      tabWithin(doc, event.shiftKey);
    }
    if (!forExcalidraw(event)) event.stopPropagation();
  };
  win.addEventListener("keydown", behind, true);
  doc.body.addEventListener("keydown", above);
  overlay.tabIndex = -1;
  overlay.style.outline = "none";
  overlay.focus();
  // A paste goes to the selection, and the note's editor would take it.
  doc.getSelection()?.removeAllRanges();
  return () => {
    win.removeEventListener("keydown", behind, true);
    doc.body.removeEventListener("keydown", above);
    // Not the note's text, where the next key would replace the drawing.
    if (!frame) return;
    frame.tabIndex = -1;
    frame.focus({ preventScroll: true });
  };
};
