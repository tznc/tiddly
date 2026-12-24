import { useEffect } from "react";
import { useSync } from "./sync/SyncProvider";
import { onWikiMessage, wikiIframe } from "./wiki/plugins/lib/messages";

type Props = { wikiId: string; linkedWikiId: string | null; isWeb?: boolean };

/** The part after `#` of a link whose notes are not open yet. */
let waiting = "";

const post = (message: object) => wikiIframe()?.contentWindow?.postMessage(message, "*");

/** Opens the notes of a link in this window's wiki, or in the wiki that loads next. */
export const openNotes = (hash: string) => {
  waiting = hash;
  if (hash) post({ type: "tiddly:notes-waiting" });
};

/** Reads the notes off the page's address, so that the same link works again. */
const takeHash = () => {
  const { hash, pathname, search } = window.location;
  if (hash.length < 2) return;
  window.history.replaceState(window.history.state, "", pathname + search);
  openNotes(hash);
};

/** The shell's half of permalinks (note-links.ts is the wiki's half). */
export const NoteLinks = ({ wikiId, linkedWikiId, isWeb = false }: Props) => {
  // Read by the wiki at the moment of the click: a copy that waits for an answer is refused.
  window.__TIDDLY_WIKI_ADDRESS__ = isWeb
    ? window.location.href.split("#")[0]
    : linkedWikiId
      ? `tiddly://wiki/${linkedWikiId}`
      : `tiddly://local/${wikiId}`;

  useEffect(
    () =>
      onWikiMessage(({ type }) => {
        if (type !== "tiddly:request-notes" || !waiting) return;
        post({ type: "tiddly:open-notes", hash: waiting });
        waiting = "";
      }),
    [],
  );

  useEffect(() => {
    if (!isWeb) return;
    takeHash();
    window.addEventListener("hashchange", takeHash);
    return () => window.removeEventListener("hashchange", takeHash);
  }, [isWeb]);
  return null;
};

export const NoteLinksHost = ({ wikiId }: { wikiId: string }) => (
  <NoteLinks
    wikiId={wikiId}
    linkedWikiId={useSync()?.state.status?.linkedWikiId ?? null}
    isWeb={import.meta.env.MODE === "web"}
  />
);
