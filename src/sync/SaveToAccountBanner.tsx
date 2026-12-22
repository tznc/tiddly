import { type RefObject, useEffect } from "react";

import { syncJoin } from "../lib/api";
import { isBrowserWiki, openedWiki, shouldJoin } from "../web/open-wiki";
import { useSync } from "./SyncProvider";

/** Web only: the label of the top bar's save button. The browser wiki is kept
 * in IndexedDB until it syncs to an account; an account wiki opened here needs
 * a sign-in first. `null` (no button) until the sync status is known
 * (`undefined`) and once linked. */
export const saveActionLabel = (linkedWikiId: string | null | undefined, accountWiki = false) =>
  linkedWikiId === null ? (accountWiki ? "Connect…" : "Save…") : null;

/** Sends the save button's label into the wiki iframe, where the top bar
 * draws it; the button opens the sync panel (SyncPanelHost). The shell asks
 * for the label once it mounts (`tiddly:request-save-state`). */
export const SaveToAccount = ({ frame }: { frame: RefObject<HTMLIFrameElement | null> }) => {
  const sync = useSync();
  const status = sync?.state.status ?? null;
  const web = import.meta.env.MODE === "web";
  const join = web && shouldJoin(openedWiki.id, status);
  const label =
    web && sync && !join
      ? saveActionLabel(status ? status.linkedWikiId : undefined, !isBrowserWiki(openedWiki.id))
      : null;

  useEffect(() => {
    if (!join || !sync) return;
    syncJoin(openedWiki.id).then(sync.driver.requestNow, (error: unknown) =>
      console.error("[tiddly] sync: could not open the account wiki", error),
    );
  }, [join]);

  useEffect(() => {
    const send = () => frame.current?.contentWindow?.postMessage({ type: "tiddly:save-state", label }, "*");
    send();
    const onMessage = (event: MessageEvent) => event.data?.type === "tiddly:request-save-state" && send();
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [label]);

  return null;
};
