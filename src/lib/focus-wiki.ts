const DIALOG = '[role="dialog"], [role="alertdialog"]';

/**
 * Gives the wiki's frame the focus, so that its keyboard shortcuts work before the first click.
 * A field or a dialog of the shell keeps it.
 */
export const focusWiki = (frame: HTMLIFrameElement | null): void => {
  const holder = document.activeElement;
  if (holder !== document.body && holder !== frame) return;
  if (!document.querySelector(DIALOG)) frame?.focus();
};

/**
 * Does the same each time a dialog leaves the shell: one opened without a button drops the focus
 * on the page. Returns a stop function.
 */
export const focusWikiAfterDialogs = (frame: () => HTMLIFrameElement | null): (() => void) => {
  const observer = new MutationObserver((records) => {
    const removed = records.flatMap((record) => [...record.removedNodes]);
    const closed = removed.some(
      (node) => node instanceof Element && (node.matches(DIALOG) || node.querySelector(DIALOG)),
    );
    // The dialog restores the focus itself in a timer that is already queued.
    if (closed) setTimeout(() => focusWiki(frame()));
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
};
