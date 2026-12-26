import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";

import { collabOpenPresence, collabSealPresence, syncNow, syncStatus } from "../lib/api";
import { isFeatureEnabled } from "../lib/feature-flags";
import { onWikiMessage, wikiIframe } from "../wiki/plugins/lib/messages";
import { VIEW_ONLY_MESSAGE, VIEW_ONLY_REQUEST_MESSAGE } from "../wiki/plugins/lib/view-only";
import { connectAuth, supabase, supabaseConfig } from "./auth";
import { SyncDriver, type SyncDriverState } from "./driver";
import { watchWiki, type PresenceOptions, type PresencePeer } from "./realtime";

/** Posted by the wiki iframe with the title this window edits, or `null`. */
export const PRESENCE_STATE_MESSAGE = "tiddly:presence-state";

/** Posted by the wiki iframe once it listens for peers, so none are lost while it starts. */
export const PRESENCE_REQUEST_MESSAGE = "tiddly:presence-request";

/** Dispatched on `window` by the bridge after each local save, delete or rename. */
export const LOCAL_CHANGE_EVENT = "tiddly:local-change";

interface SyncContextValue {
  driver: SyncDriver;
  state: SyncDriverState;
  /** After the user signs out, the wiki is a local copy that takes edits again. */
  forgetRole: () => void;
}

const SyncContext = createContext<SyncContextValue | null>(null);

/** `null` outside a wiki, or when the build has no Supabase project. */
export const useSync = () => useContext(SyncContext);

/**
 * Runs sync for the open wiki while mounted. `onPulled` runs after remote
 * changes land on disk, so the iframe can reload them at once. `onPeers`
 * gets the other devices on the wiki whenever presence changes.
 */
export const SyncProvider = ({
  wikiId,
  onPulled,
  onPeers,
  children,
}: {
  wikiId: string;
  onPulled: () => void;
  onPeers: (peers: PresencePeer[]) => void;
  children: ReactNode;
}) => {
  const driver = useMemo(() => new SyncDriver({ syncNow, syncStatus, onPulled }), [wikiId]);
  const [state, setState] = useState(driver.state);

  useEffect(() => {
    if (!supabase || !supabaseConfig) return;
    const unsubscribe = driver.subscribe(setState);
    const disconnectAuth = connectAuth(supabase, supabaseConfig, undefined, driver.requestNow);
    const unlistenFocus = listen("tauri://focus", driver.requestNow);
    window.addEventListener(LOCAL_CHANGE_EVENT, driver.requestSoon);
    driver.start();
    return () => {
      driver.stop();
      unsubscribe();
      disconnectAuth();
      void unlistenFocus.then((fn) => fn());
      window.removeEventListener(LOCAL_CHANGE_EVENT, driver.requestSoon);
    };
  }, [driver]);

  // A viewer's wiki is view-only. The role of the last round is kept for a start offline.
  const roleKey = `tiddly:view-only:${wikiId}`;
  // Null when the round could not read the role: the last known one holds.
  const reported = state.lastReport?.viewOnly ?? undefined;
  const unshared = state.status !== null && !state.status.linkedWikiId;
  const viewOnly = !unshared && (reported ?? localStorage.getItem(roleKey) === "true");
  useEffect(() => {
    if (reported !== undefined) localStorage.setItem(roleKey, String(reported));
  }, [roleKey, reported]);
  useEffect(() => {
    if (!supabase) return;
    const post = () => wikiIframe()?.contentWindow?.postMessage({ type: VIEW_ONLY_MESSAGE, viewOnly }, "*");
    post();
    return onWikiMessage(({ type }) => {
      if (type === VIEW_ONLY_REQUEST_MESSAGE) post();
    });
  }, [viewOnly]);

  // Pull as soon as another device pushes to this wiki, and share presence.
  const watchedWikiId = state.status?.signedIn ? state.status.linkedWikiId : null;
  const sharesPresence = isFeatureEnabled("collab");
  const editing = useRef<string | null>(null);
  const peersTo = useRef(onPeers);
  peersTo.current = onPeers;
  const leaving = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    const client = supabase;
    if (!client || !watchedWikiId) return;
    let peers: PresencePeer[] = [];
    let cancelled = false;
    let watch: ReturnType<typeof watchWiki> | undefined;
    const presence: PresenceOptions = {
      key: crypto.randomUUID(),
      seal: () => collabSealPresence(JSON.stringify({ editing: editing.current })),
      open: async (sealed) => {
        try {
          const { userId, deviceId, state } = await collabOpenPresence(sealed);
          return { userId, deviceId, state };
        } catch {
          return null;
        }
      },
      onPeers: (next) => {
        peers = next;
        peersTo.current(next);
      },
    };
    // The same topic can be joined again only after the last watch has left it.
    void leaving.current.then(() => {
      if (cancelled) return;
      watch = watchWiki(client, watchedWikiId, driver.requestNow, sharesPresence ? presence : undefined);
    });
    const stopMessages = onWikiMessage((message) => {
      if (message.type === PRESENCE_REQUEST_MESSAGE) peersTo.current(peers);
      if (message.type !== PRESENCE_STATE_MESSAGE) return;
      const next = typeof message.editing === "string" ? message.editing : null;
      if (next === editing.current) return;
      editing.current = next;
      watch?.retrack();
    });
    return () => {
      cancelled = true;
      stopMessages();
      if (watch) leaving.current = watch.stop();
    };
  }, [driver, watchedWikiId, sharesPresence]);

  const value = useMemo(() => {
    const forgetRole = () => {
      localStorage.removeItem(roleKey);
      driver.forgetReport();
    };
    return { driver, state, forgetRole };
  }, [driver, state, roleKey]);
  return <SyncContext.Provider value={supabase ? value : null}>{children}</SyncContext.Provider>;
};
