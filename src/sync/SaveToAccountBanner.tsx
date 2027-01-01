import { type RefObject, useEffect, useState } from "react";

import { syncJoin } from "../lib/api";
import { isBrowserWiki, openedWiki, shouldJoin } from "../web/open-wiki";
import { onWikiMessage } from "../wiki/plugins/lib/messages";
import { supabase } from "./auth";
import type { SyncDriverState } from "./driver";
import { useSync } from "./SyncProvider";

type SaveState =
  /** Something for the user to do: the text and its button. */
  | { status: string; action: string }
  /** The sync status, as one button. */
  | { status: string; icon: "synced" | "syncing" | "stopped" };

/** Web only: what the top bar says about where the wiki is kept, and its
 * button. The browser wiki is kept in IndexedDB until it syncs to an account;
 * an account wiki opened here needs a sign-in first, and then shows its sync
 * status. `null` (nothing shown) until that status is known. */
export const saveState = (
  { status, syncing, lastError, lastSyncedAt }: SyncDriverState,
  accountWiki = false,
): SaveState | null => {
  if (!status) return null;
  if (!status.linkedWikiId) {
    return accountWiki
      ? { status: "Not connected yet", action: "Connect to account" }
      : { status: "Saved in this browser", action: "Save to account" };
  }
  if (!status.signedIn) return { status: "Signed out", action: "Sign in" };
  if (!status.keysReady) return { status: "Not syncing", action: "Set up sync" };
  if (lastError === "network") return { status: "Offline", icon: "stopped" };
  if (lastError === "rate_limited") return { status: "Waiting to sync", icon: "syncing" };
  if (lastError || status.unreadableFile) return { status: "Sync paused", icon: "stopped" };
  // A round with nothing to send runs every 30 seconds: showing it would make the top bar flicker.
  if (syncing && (status.pending > 0 || !lastSyncedAt)) return { status: "Syncing…", icon: "syncing" };
  if (status.pending > 0) return { status: "Waiting to sync", icon: "syncing" };
  return { status: "Synced", icon: "synced" };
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
  // At start the sync status is "signed out" until the saved session is read.
  const [noSession, setNoSession] = useState(false);
  const starting = !!status?.linkedWikiId && !status.signedIn && !noSession;
  const shown = web && sync && (!join || joinFailed) && !starting;
  const state = shown ? saveState(sync.state, !isBrowserWiki(openedWiki.id)) : null;

  useEffect(() => {
    if (!web || !supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setNoSession(!session));
    return () => data.subscription.unsubscribe();
  }, []);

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
    return onWikiMessage(({ type }) => type === "tiddly:request-save-state" && send());
  }, [state?.status]);

  return null;
};
