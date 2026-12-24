/**
 * Notices plugins that broke or froze the start of the wiki, and finds which ones to turn off. A plugin
 * that freezes the app throws no error, and it would freeze every start after that.
 */

type Pack = Record<string, string>;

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

/** Takes the mark of a start away. */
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

const goodKeyOf = (wikiId: string) => `tiddly.plugins.good:${wikiId}`;
const repairedKeyOf = (wikiId: string) => `tiddly.plugins.repaired:${wikiId}`;

const fingerprint = (text = "") => {
  let hash = 0;
  for (let at = 0; at < text.length; at++) hash = (Math.imul(hash, 31) + text.charCodeAt(at)) | 0;
  return `${text.length}-${hash >>> 0}`;
};

/** Remembers the plugins of a start that went well. */
export const markStartedWell = (wikiId: string, packs: Pack[]) => {
  markStarted(wikiId);
  forgetRepair(wikiId);
  try {
    const marks = Object.fromEntries(packs.map(({ title, text }) => [title, fingerprint(text)]));
    localStorage.setItem(goodKeyOf(wikiId), JSON.stringify(marks));
  } catch {
    // Without storage only an error can name a plugin.
  }
};

/** Marks that the faulty plugins are off now. When the next start fails too, safe mode is next. */
export const markRepaired = (wikiId: string) => {
  try {
    localStorage.setItem(repairedKeyOf(wikiId), "1");
  } catch {
    // Without storage each failed start turns off one more plugin.
  }
};

export const forgetRepair = (wikiId: string) => {
  try {
    localStorage.removeItem(repairedKeyOf(wikiId));
  } catch {
    // Nothing was marked either.
  }
};

/**
 * The plugins to turn off after a failed start: the one that the error names, or else those that are new
 * or changed since the last good start. Empty when that is unknown or did not help.
 */
export const faultyPlugins = (wikiId: string, packs: Pack[], stack = ""): Pack[] => {
  let good: Record<string, string> | null = null;
  try {
    if (localStorage.getItem(repairedKeyOf(wikiId))) return [];
    good = JSON.parse(localStorage.getItem(goodKeyOf(wikiId)) ?? "null");
  } catch {
    // Unknown.
  }
  const at = ({ title }: Pack) => stack.indexOf(`${title}/`);
  const [named] = packs.filter((pack) => at(pack) >= 0).sort((a, b) => at(a) - at(b));
  if (named) return [named];
  if (!good) return packs.length === 1 ? packs : [];
  return packs.filter(({ title, text }) => good[title] !== fingerprint(text));
};
