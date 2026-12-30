/** What a read-only view lets a press reach: what opens a note or a page, or only shows more of the text. */
const OPENS = "a, summary, [data-reader], .tiddly-pdf-open";

/**
 * Makes what a read-only note draws inert, such as a widget's button, a checkbox or an outline's line: none of
 * them acts, takes the caret or writes. Links still open, and text can still be selected.
 */
export function lockReading(root: HTMLElement): void {
  const stop = (event: Event) => {
    const target = (event.target as Element).closest(`${OPENS}, button, input, label, select`);
    if (target?.matches(OPENS)) return;
    // Before the control, and before the editor or React take the event for a block.
    event.preventDefault();
    event.stopPropagation();
  };
  for (const type of ["click", "dblclick", "input", "beforeinput", "change", "dragstart", "drop"]) {
    root.addEventListener(type, stop, true);
  }
  root.addEventListener("focusin", ({ target }) => {
    const field = target as HTMLElement;
    if (field.matches("input, textarea, select, [contenteditable=true]")) field.blur();
  });
}

/** Takes away what suggests editing: handles, edit buttons, the text cursor and hover on a block. */
export const READING_CLASSES = [
  "[&_[data-drag-handle]]:hidden [&_[aria-label='Change_embedded_note']]:hidden",
  "[&_.tiddly-excalidraw-edit]:hidden! [&_.tiddly-babel-run]:hidden!",
  "[&_[data-block].cursor-text]:cursor-auto [&_[data-block].cursor-text:hover]:bg-transparent! [&_.tiddly-embed-chip]:cursor-pointer! [&_.tiddly-cite-chip]:cursor-auto",
  "[&_:is(input,label,select,textarea,button:not([data-reader],.tiddly-pdf-open))]:pointer-events-none",
].join(" ");
