import { useEffect, useRef } from "react";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";

const WIKI_LINK = /^tiddly:\/\/wiki\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?(#.*)?$/i;
const LOCAL_LINK = /^tiddly:\/\/local\/([a-z0-9-]+)\/?(#.*)?$/i;

export type WikiLink = {
  id: string;
  /** Whether `id` is the wiki's remote id. If not, it is the wiki's id on this device. */
  isSynced: boolean;
  /** `#<note>` or `#<note>:<list of notes>`, or "". */
  hash: string;
};

/** The wiki and notes of a tiddly://wiki/<remote id> or tiddly://local/<id> link, or null for any other link. */
export const parseWikiLink = (url: string): WikiLink | null => {
  const synced = WIKI_LINK.exec(url);
  const [, id, hash = ""] = synced ?? LOCAL_LINK.exec(url) ?? [];
  return id ? { id: id.toLowerCase(), isSynced: synced !== null, hash } : null;
};

/**
 * Calls `open` with each link to a wiki: the link
 * that started the app, and any link sent to it while it runs. The
 * tiddly.app dashboard's "Open in app" button and Copy > Permalink make these links.
 */
export const useWikiDeepLinks = (open: (link: WikiLink) => void) => {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const handle = (urls: string[] | null) => {
      for (const url of urls ?? []) {
        const link = parseWikiLink(url);
        if (link) latest.current(link);
      }
    };
    void getCurrent().then(handle, () => {});
    const unlisten = onOpenUrl(handle);
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);
};
