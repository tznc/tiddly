/**
 * The More button of the note whose More menu holds `element`. A dialog that the menu opened gives it
 * the focus on close, because the menu entry is hidden by then.
 */
export const noteMenuMore = (element: Element | null): HTMLElement | null =>
  element
    ?.closest(".tiddly-note-menu")
    ?.closest(".tc-tiddler-frame")
    ?.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? null;
