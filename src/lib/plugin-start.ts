/**
 * Notices plugins that broke or froze the start of the wiki, and finds which ones to turn off. A plugin
 * that freezes the app throws no error, and it would freeze every start after that.
 */

type Pack = Record<string, string>;

/** A start that hangs later than this after the page is drawn is not noticed. */
export const SETTLE_MS = 3_000;
/** A younger mark can belong to another window that is starting now. */
export const FROZEN_AFTER_MS = 5_000;

type Fact = "starting" | "good" | "repaired";
const keyOf = (fact: Fact, wikiId: string) => `tiddly.plugins.${fact}:${wikiId}`;

/** Without storage a frozen start is not noticed, and only an error can name a plugin. */
const write = (fact: Fact, wikiId: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(keyOf(fact, wikiId));
    else localStorage.setItem(keyOf(fact, wikiId), value);
  } catch {
    // Blocked or full.
  }
};
const read = (fact: Fact, wikiId: string) => {
  try {
    return localStorage.getItem(keyOf(fact, wikiId));
  } catch {
    return null;
  }
};

/** Marks that the wiki starts with installed plugins. Closing the page normally takes the mark away. */
export const markStarting = (wikiId: string) => write("starting", wikiId, String(Date.now()));
export const markStarted = (wikiId: string) => write("starting", wikiId, null);

/** Whether the last start of this wiki never finished. */
export const didStartFreeze = (wikiId: string) => {
  const started = Number(read("starting", wikiId));
  return started > 0 && Date.now() - started > FROZEN_AFTER_MS;
};

/** Marks that the faulty plugins are off now. When the next start fails too, safe mode is next. */
export const markRepaired = (wikiId: string) => write("repaired", wikiId, "1");
export const forgetRepair = (wikiId: string) => write("repaired", wikiId, null);

const fingerprint = (text = "") => {
  let hash = 0;
  for (let at = 0; at < text.length; at++) hash = (Math.imul(hash, 31) + text.charCodeAt(at)) | 0;
  return `${text.length}-${hash >>> 0}`;
};

/** Remembers the plugins of a start that went well. */
export const markStartedWell = (wikiId: string, packs: Pack[]) => {
  markStarted(wikiId);
  forgetRepair(wikiId);
  write("good", wikiId, JSON.stringify(Object.fromEntries(packs.map(({ title, text }) => [title, fingerprint(text)]))));
};

/**
 * The plugins to turn off after a failed start: the one that the error names, or else those that are new
 * or changed since the last good start. Empty when that is unknown or did not help.
 */
export const faultyPlugins = (wikiId: string, packs: Pack[], stack = ""): Pack[] => {
  if (read("repaired", wikiId)) return [];
  const at = ({ title }: Pack) => stack.indexOf(`${title}/`);
  const [named] = packs.filter((pack) => at(pack) >= 0).sort((a, b) => at(a) - at(b));
  if (named) return [named];
  const good: Record<string, string> | null = JSON.parse(read("good", wikiId) ?? "null");
  if (!good) return packs.length === 1 ? packs : [];
  return packs.filter(({ title, text }) => good[title] !== fingerprint(text));
};
