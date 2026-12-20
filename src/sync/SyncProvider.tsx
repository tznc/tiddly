import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { listen } from "@tauri-apps/api/event";

import { collabOpenPresence, collabSealPresence, syncNow, syncStatus } from "../lib/api";
import { connectAuth, supabase, supabaseConfig } from "./auth";
import { SyncDriver, type SyncDriverState } from "./driver";
import { watchWiki, type PresencePeer } from "./realtime";

/** Posted by the wiki iframe with the title this window edits, or `null`. */
export const PRESENCE_STATE_MESSAGE = "tiddly:presence-state";

/** Dispatched on `window` by the bridge after each local save, delete or rename. */
export const LOCAL_CHANGE_EVENT = "tiddly:local-change";

interface SyncContextValue {
  driver: SyncDriver;
  state: SyncDriverState;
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
  const driver = useMemo(
    () => new SyncDriver({ syncNow, syncStatus, onPulled }),
    [wikiId],
  );
  const [state, setState] = useState(driver.state);

  useEffect(() => {
    if (!supabase || !supabaseConfig) return;
    const unsubscribe = driver.subscribe(setState);
    const disconnectAuth = connectAuth(
      supabase,
      supabaseConfig,
      undefined,
      driver.requestNow,
    );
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

  // Pull as soon as another device pushes to this wiki, and share presence.
  const linkedWikiId = state.status?.linkedWikiId ?? null;
  const editing = useRef<string | null>(null);
  const peersTo = useRef(onPeers);
  peersTo.current = onPeers;
  useEffect(() => {
    if (!supabase || !linkedWikiId) return;
    const { stop, retrack } = watchWiki(supabase, linkedWikiId, driver.requestNow, {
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
      onPeers: (peers) => peersTo.current(peers),
    });
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== PRESENCE_STATE_MESSAGE) return;
      const next = typeof event.data.editing === "string" ? event.data.editing : null;
      if (next === editing.current) return;
      editing.current = next;
      retrack();
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      stop();
    };
  }, [driver, linkedWikiId]);

  const value = useMemo(() => ({ driver, state }), [driver, state]);
  return (
    <SyncContext.Provider value={supabase ? value : null}>
      {children}
    </SyncContext.Provider>
  );
};
