import { useEffect, useRef } from "react";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";

const WIKI_LINK = /^tiddly:\/\/wiki\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

/** The remote wiki id in a tiddly://wiki/<id> link, or null for any other link. */
export const parseWikiLink = (url: string): string | null =>
  WIKI_LINK.exec(url)?.[1]?.toLowerCase() ?? null;

/**
 * Calls `open` with the wiki id of each tiddly://wiki/<id> link: the link
 * that started the app, and any link sent to it while it runs. The
 * tiddly.app dashboard's "Open in app" button sends these links.
 */
export const useWikiDeepLinks = (open: (wikiId: string) => void) => {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const handle = (urls: string[] | null) => {
      for (const url of urls ?? []) {
        const id = parseWikiLink(url);
        if (id) latest.current(id);
      }
    };
    void getCurrent().then(handle, () => {});
    const unlisten = onOpenUrl(handle);
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);
};
