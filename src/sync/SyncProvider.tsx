import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { listen } from "@tauri-apps/api/event";

import { syncNow, syncStatus } from "../lib/api";
import { connectAuth, supabase, supabaseConfig } from "./auth";
import { SyncDriver, type SyncDriverState } from "./driver";
import { watchWiki } from "./realtime";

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
 * changes land on disk, so the iframe can reload them at once.
 */
export const SyncProvider = ({
  wikiId,
  onPulled,
  children,
}: {
  wikiId: string;
  onPulled: () => void;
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

  // Pull as soon as another device pushes to this wiki.
  const linkedWikiId = state.status?.linkedWikiId ?? null;
  useEffect(() => {
    if (!supabase || !linkedWikiId) return;
    return watchWiki(supabase, linkedWikiId, driver.requestNow);
  }, [driver, linkedWikiId]);

  const value = useMemo(() => ({ driver, state }), [driver, state]);
  return (
    <SyncContext.Provider value={supabase ? value : null}>
      {children}
    </SyncContext.Provider>
  );
};
