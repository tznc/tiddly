/**
 * Notices plugins that froze the app while the wiki started. Such a plugin throws no error, and it
 * would freeze every start after that, so the next start must leave installed plugins off.
 */

/** A start that hangs later than this after the page is drawn is not noticed. */
export const SETTLE_MS = 3_000;
/** A younger mark can belong to another window that is starting now. */
export const FROZEN_AFTER_MS = 5_000;

const keyOf = (wikiId: string) => `tiddly.plugins.starting:${wikiId}`;

/** Marks that the wiki starts with installed plugins. Closing the page normally takes the mark away. */
export const markStarting = (wikiId: string) => {
  try {
    localStorage.setItem(keyOf(wikiId), String(Date.now()));
  } catch {
    // Without storage a frozen start is not noticed.
  }
};

export const markStarted = (wikiId: string) => {
  try {
    localStorage.removeItem(keyOf(wikiId));
  } catch {
    // Nothing was marked either.
  }
};

/** Whether the last start of this wiki never finished. */
export const didStartFreeze = (wikiId: string) => {
  try {
    const started = Number(localStorage.getItem(keyOf(wikiId)));
    return started > 0 && Date.now() - started > FROZEN_AFTER_MS;
  } catch {
    return false;
  }
};
