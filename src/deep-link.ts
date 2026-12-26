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

export type Share = {
  /** The shared web page, or "" when there is none. */
  url: string;
  title: string;
  /** Text quoted from the page, or "". */
  text: string;
};

/** What a tiddly://share?url=…&text=…&title=… link shares, or null for any other link. */
export const parseShareLink = (link: string): Share | null => {
  if (!/^tiddly:\/\/share\/?\?/i.test(link)) return null;
  const params = new URLSearchParams(link.slice(link.indexOf("?")));
  const read = (name: string) => params.get(name)?.trim() ?? "";
  // Android browsers share the address inside the text.
  const [inText = ""] = /https?:\/\/\S+$|https?:\/\/\S+/i.exec(read("text")) ?? [];
  const url = /^https?:\/\/\S+$/i.test(read("url")) ? read("url") : inText;
  const text = read("text").replace(inText, "").trim();
  return { url, title: read("title"), text: text.replace(/^["“](.*)["”]$/s, "$1") };
};

/** Calls `open` with what `parse` reads from the link that started the app, and from any sent to it while it runs. */
const useDeepLinks = <Link>(parse: (url: string) => Link | null, open: (link: Link) => void) => {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const handle = (urls: string[] | null) => {
      for (const url of urls ?? []) {
        const link = parse(url);
        if (link) latest.current(link);
      }
    };
    void getCurrent().then(handle, () => {});
    const unlisten = onOpenUrl(handle);
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [parse]);
};

/** Links to a wiki. The tiddly.app dashboard's "Open in app" button and Copy > Permalink make them. */
export const useWikiDeepLinks = (open: (link: WikiLink) => void) => useDeepLinks(parseWikiLink, open);

/** Pages that other apps share with Tiddly. */
export const useShareLinks = (open: (share: Share) => void) => useDeepLinks(parseShareLink, open);
