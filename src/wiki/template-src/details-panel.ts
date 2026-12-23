import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

/** Local storage, not a tiddler: the choice belongs to this device and must not land in the wiki folder. */
export const DETAILS_PANEL_STORAGE_KEY = "tiddly-details-panel";

const readOpen = (): boolean => {
  try {
    return localStorage.getItem(DETAILS_PANEL_STORAGE_KEY) !== "closed";
  } catch {
    return true;
  }
};

// The header and the panel are separate React roots, so the state lives outside both.
let open = readOpen();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useDetailsPanelOpen = (): boolean => useSyncExternalStore(subscribe, () => open);

const setOpen = (next: boolean): void => {
  open = next;
  const restore = holdReadingPosition();
  flushSync(() => listeners.forEach((listener) => listener()));
  restore();
};

/** Opens the panel for something the user asked to see. Not saved, as it is not a choice about the panel. */
export const revealDetailsPanel = (): void => {
  if (!open) setOpen(true);
};

export const toggleDetailsPanel = (): void => {
  setOpen(!open);
  try {
    localStorage.setItem(DETAILS_PANEL_STORAGE_KEY, open ? "open" : "closed");
  } catch {
    // Storage is off: the choice lasts until the wiki closes.
  }
};

/** ⌘\ or Ctrl+\. With Alt it is AltGr, which types a backslash on some keyboards. */
export const isDetailsPanelShortcut = (event: KeyboardEvent): boolean =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  !event.shiftKey &&
  (event.key === "\\" || event.code === "Backslash");

/** The caret if it is on screen, else the first line of text that is. */
const readingPosition = (main: Element): Range | null => {
  const view = main.getBoundingClientRect();
  const top = Math.max(view.top, main.querySelector(".river-hd")?.getBoundingClientRect().bottom ?? 0);
  const selection = document.getSelection();
  if (selection?.rangeCount && main.contains(selection.anchorNode) && main.contains(document.activeElement)) {
    const caret = selection.getRangeAt(0).cloneRange();
    const rect = caret.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > top && rect.top < view.bottom) return caret;
  }
  const texts = document.createTreeWalker(main.querySelector(".tc-story-river") ?? main, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const isBelowTop = () => {
    const rect = range.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > top;
  };
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    range.selectNodeContents(text);
    if (!isBelowTop()) continue;
    let from = 0;
    let to = text.length - 1;
    while (from < to) {
      const middle = (from + to) >> 1;
      range.setStart(text, from);
      range.setEnd(text, middle + 1);
      if (isBelowTop()) to = middle;
      else from = middle + 1;
    }
    range.setStart(text, from);
    range.setEnd(text, from + 1);
    return range;
  }
  return null;
};

/**
 * Rewrapping moves text up or down. WebKit has no scroll anchoring, so call this before a change of width and
 * the function it returns after: that puts the reader's line back where it was.
 */
export const holdReadingPosition = (): (() => void) => {
  const main = document.querySelector("main");
  const position = main && readingPosition(main);
  if (!position) return () => {};
  const top = position.getBoundingClientRect().top;
  return () => {
    main.scrollTop += position.getBoundingClientRect().top - top;
  };
};
