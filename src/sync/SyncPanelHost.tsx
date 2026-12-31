import { useEffect, useState } from "react";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import {
  syncApproveLink,
  syncEnable,
  syncErrorCode,
  syncFinishLink,
  syncJoin,
  syncListDevices,
  syncRequestLink,
  syncRestoreKeys,
  syncSetupKeys,
  syncSignOut,
  syncUnlinkDevice,
  webMoveToAccount,
  collabAcceptInvite,
  collabMyInvites,
} from "../lib/api";
import { listenInWindow } from "../lib/listen-in-window";
import { supabase } from "./auth";
import { removeBrowserWiki } from "../web/browser-wikis";
import { isAccountWiki, openedWiki, switchToAccountWiki } from "../web/open-wiki";
import { onWikiMessage } from "../wiki/plugins/lib/messages";
import { completeSignIn, startGoogleSignIn } from "./oauth";
import { SyncPanel, type SyncPanelActions } from "./SyncPanel";
import { useSync } from "./SyncProvider";

/** Emitted by the native File > Sync… menu item. */
export const OPEN_SYNC_EVENT = "open-sync";

const isWeb = import.meta.env.MODE === "web";

/** On the web, Google sign-in leaves the page and comes back to it with a
 * `?code=` that supabase-js exchanges (detectSessionInUrl); reopen the panel. */
const returnedFromSignIn = isWeb && new URLSearchParams(window.location.search).has("code");

/** Sync errors arrive as "<code>: <message>"; the panel shows the message. */
const readable = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return new Error(syncErrorCode(error) ? text.slice(text.indexOf(":") + 1).trim() : text);
};

/** Binds the sync panel to supabase-js, the sync commands and the driver. */
export const SyncPanelHost = () => {
  const sync = useSync();
  const [open, setOpen] = useState(returnedFromSignIn);

  useEffect(() => {
    const unlisten = listenInWindow(OPEN_SYNC_EVENT, () => setOpen(true));
    // The wiki iframe asks for it too, e.g. the AI plugin's upgrade prompt.
    const stop = onWikiMessage(({ type }) => type === "tiddly:open-sync" && setOpen(true));
    return () => {
      void unlisten.then((fn) => fn());
      stop();
    };
  }, []);

  // Google sign-in comes back as a tiddly://auth/callback link, either to the
  // running app or as the link that started it.
  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    const finish = (urls: string[] | null) => {
      for (const url of urls ?? []) {
        completeSignIn(client, url).then(
          (signedIn) => signedIn && setOpen(true),
          (error: unknown) => console.error("[tiddly] sync: Google sign-in failed", error),
        );
      }
    };
    void getCurrent().then(finish, () => {});
    const unlisten = onOpenUrl(finish);
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  // Rename wiki… in the wiki switcher: the account's list of wikis shows the new name too.
  const linkedWikiId = sync?.state.status?.signedIn ? sync.state.status.linkedWikiId : null;
  useEffect(() => {
    const client = supabase;
    if (!client || !linkedWikiId) return;
    return onWikiMessage(({ type, name }) => {
      if (type !== "tiddly:wiki-renamed" || typeof name !== "string") return;
      void client.rpc("set_wiki_name", { p_wiki_id: linkedWikiId, p_name: name }).then(({ error }) => {
        if (error) toast.error("The new name could not be saved to your account.");
      });
    });
  }, [linkedWikiId]);

  if (!sync || !supabase) return null;
  const { driver, state } = sync;
  const client = supabase;

  const command = async <T,>(call: () => Promise<T>): Promise<T> => {
    let result: T;
    try {
      result = await call();
    } catch (error) {
      const code = syncErrorCode(error);
      if (code) driver.noteError(code);
      throw readable(error);
    }
    driver.requestNow();
    return result;
  };

  const actions: SyncPanelActions = {
    signInWithGoogle: () =>
      isWeb
        ? startGoogleSignIn(client, async (url) => window.location.assign(url), window.location.href)
        : startGoogleSignIn(client, openUrl),
    setupKeys: () => command(syncSetupKeys),
    restoreKeys: (recoveryKey) => command(() => syncRestoreKeys(recoveryKey)),
    requestLink: syncRequestLink,
    // Refresh status only once linked, not on every poll.
    finishLink: async () => (await syncFinishLink()) && (await command(async () => true)),
    approveLink: (code) => command(() => syncApproveLink(code)),
    listDevices: syncListDevices,
    unlinkDevice: (id) => command(() => syncUnlinkDevice(id)),
    listInvites: collabMyInvites,
    acceptInvite: collabAcceptInvite,
    enable: async () => {
      const saved: unknown = await command(syncEnable);
      // On the web the browser wiki becomes the account wiki: reopen on its address.
      if (isWeb) {
        const { wikiId } = saved as { wikiId: string };
        await switchToAccountWiki(
          wikiId,
          {
            move: webMoveToAccount,
            forget: () => removeBrowserWiki(localStorage, openedWiki.id),
            // Replaced, so that Back does not return to an address that is empty now.
            go: (url) => window.location.replace(url),
          },
          client,
        );
      }
    },
    listWikis: async () => {
      const { data, error } = await client.from("wikis").select("id, created_at").order("created_at");
      if (error) throw error;
      return data.map((row) => ({ id: row.id as string, createdAt: row.created_at as string }));
    },
    join: async (wikiId) => void (await command(() => syncJoin(wikiId))),
    syncNow: driver.requestNow,
    openWeb: async (page) => {
      if (isWeb) window.open(`/${page}/`, "_blank", "noopener");
      else await openUrl(`https://tiddly.app/${page}/`);
    },
    signOut: async () => {
      // Wipe the key first: a failed server sign-out must not leave it behind.
      await syncSignOut();
      const { error } = await client.auth.signOut();
      if (error) throw error;
    },
  };

  const web = isWeb ? { accountWikiId: isAccountWiki(openedWiki.id) ? openedWiki.id : null } : undefined;
  return <SyncPanel open={open} onOpenChange={setOpen} state={state} actions={actions} web={web} />;
};
