// What was published from this device: each wiki's last settings, and which wiki made each site.
// It stays out of the wiki, because a published wiki carries its $:/config tiddlers with it.
import type { PublishOptions } from "./client";

type Memory = {
  wikis: Record<string, PublishOptions>;
  /** By "<username>/<address>". */
  sites: Record<string, { wiki: string; name: string }>;
};

const KEY = "tiddly:publish";

export const readMemory = (): Memory => {
  try {
    return { wikis: {}, sites: {}, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { wikis: {}, sites: {} };
  }
};

export const updateMemory = (change: (memory: Memory) => void): void => {
  const memory = readMemory();
  change(memory);
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch (error) {
    // Publishing still works; the next publish starts from the defaults and asks again.
    console.warn("[tiddly] could not remember the publish settings", error);
  }
};
