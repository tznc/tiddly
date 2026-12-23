import { type RefObject, useEffect, useState } from "react";

import { syncJoin } from "../lib/api";
import { isBrowserWiki, openedWiki, shouldJoin } from "../web/open-wiki";
import { useSync } from "./SyncProvider";

/** Web only: what the top bar says about where the wiki is kept, and its
 * button. The browser wiki is kept in IndexedDB until it syncs to an account;
 * an account wiki opened here needs a sign-in first. `null` (nothing shown)
 * until the sync status is known (`undefined`) and once linked. */
export const saveState = (linkedWikiId: string | null | undefined, accountWiki = false) => {
  if (linkedWikiId !== null) return null;
  return accountWiki
    ? { status: "Not connected yet", action: "Connect to account" }
    : { status: "Saved in this browser", action: "Save to account" };
};

/** Sends the save state into the wiki iframe, where the top bar draws it; its
 * button opens the sync panel (SyncPanelHost). The top bar asks for the state
 * once it mounts (`tiddly:request-save-state`). */
export const SaveToAccount = ({ frame }: { frame: RefObject<HTMLIFrameElement | null> }) => {
  const sync = useSync();
  const status = sync?.state.status ?? null;
  const web = import.meta.env.MODE === "web";
  const join = web && shouldJoin(openedWiki.id, status);
  const [joinFailed, setJoinFailed] = useState(false);
  const shown = web && sync && status && (!join || joinFailed);
  const state = shown ? saveState(status.linkedWikiId, !isBrowserWiki(openedWiki.id)) : null;

  useEffect(() => {
    if (!join || !sync) return;
    syncJoin(openedWiki.id).then(sync.driver.requestNow, (error: unknown) => {
      console.error("[tiddly] sync: could not open the account wiki", error);
      setJoinFailed(true);
    });
  }, [join]);

  useEffect(() => {
    const send = () => frame.current?.contentWindow?.postMessage({ type: "tiddly:save-state", state }, "*");
    send();
    const onMessage = (event: MessageEvent) => event.data?.type === "tiddly:request-save-state" && send();
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [state?.action]);

  return null;
};
