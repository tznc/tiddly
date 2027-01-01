import { type RefObject, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/alert-dialog";
import { Button } from "../components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../components/dialog";
import { Input } from "../components/input";
import { webDeleteWiki } from "../lib/api";
import { choseToStay, leaveWiki } from "../lib/leave-wiki";
import { supabase } from "../sync/auth";
import { useSync } from "../sync/SyncProvider";
import { onWikiMessage } from "../wiki/plugins/lib/messages";
import {
  addBrowserWiki,
  browserWikis,
  browserWikiUrl,
  listedWikis,
  removeBrowserWiki,
  renameBrowserWiki,
} from "./browser-wikis";
import { type AccountWiki, accountWikis, UNSAVED } from "./open-wiki";
import { idbStorage } from "./wiki-storage";

/** Web only: gives the wiki switcher in the iframe the wikis of this browser
 * and of the signed-in account (`tiddly:wiki-list`, on `tiddly:request-wikis`), opens the one it picks
 * (`tiddly:open-wiki`), asks for a name on New wiki… (`tiddly:new-wiki`),
 * keeps the open wiki's name on the list (`tiddly:wiki-title`), and deletes
 * the open wiki once confirmed (`tiddly:delete-wiki`). */
export const BrowserWikisHost = ({
  frame,
  activeId,
  go,
}: {
  frame: RefObject<HTMLIFrameElement | null>;
  activeId: string;
  go: (url: string, replace?: boolean) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<{ name: string; state?: "busy" | "failed" }>();
  /** Opens a wiki once the open one has saved its last changes. */
  const leaveFor = (url: () => string) =>
    leaveWiki(frame.current, async () => go(url())).catch((reason: unknown) => {
      if (!choseToStay(reason)) toast.error(reason instanceof Error ? reason.message : String(reason));
    });

  const signedIn = !!useSync()?.state.status?.signedIn;
  const account = useRef<AccountWiki[]>([]);
  const sendWikis = async () => {
    const here = await listedWikis(localStorage, idbStorage, activeId);
    const wikis = [...here, ...account.current.map(({ id, name }) => ({ id, name, account: true }))];
    frame.current?.contentWindow?.postMessage({ type: "tiddly:wiki-list", activeId, wikis }, "*");
  };

  useEffect(() => {
    if (!signedIn || !supabase) return;
    let live = true;
    const show = (wikis: AccountWiki[]) => {
      account.current = wikis;
      void sendWikis();
    };
    accountWikis(supabase).then(
      (wikis) => live && show(wikis),
      (error: unknown) => console.error("[tiddly] could not list the account's wikis", error),
    );
    return () => {
      live = false;
      show([]);
    };
  }, [signedIn, activeId]);

  useEffect(() => {
    return onWikiMessage(({ type, title, id }) => {
      if (type === "tiddly:request-wikis") {
        void sendWikis();
      } else if (type === "tiddly:wiki-title") {
        renameBrowserWiki(localStorage, activeId, String(title));
      } else if (type === "tiddly:open-wiki") {
        // Only a wiki on the list: the id becomes an address.
        const wiki = browserWikis(localStorage).find((w) => w.id === id);
        const url = wiki ? browserWikiUrl(wiki.id) : account.current.find((w) => w.id === id)?.url;
        if (url) void leaveFor(() => url);
      } else if (type === "tiddly:new-wiki") {
        setName("");
        setOpen(true);
      } else if (type === "tiddly:delete-wiki") {
        const wiki = browserWikis(localStorage).find((w) => w.id === activeId);
        if (wiki) setDeleting({ name: wiki.name });
      }
    });
  }, [activeId, go]);

  const taken = open && browserWikis(localStorage).some((w) => w.name.toLowerCase() === name.trim().toLowerCase());
  const create = () => {
    setOpen(false);
    void leaveFor(() => browserWikiUrl(addBrowserWiki(localStorage, name)));
  };

  const remove = async (name: string) => {
    setDeleting({ name, state: "busy" });
    try {
      await webDeleteWiki();
      removeBrowserWiki(localStorage, activeId);
      const [next] = await listedWikis(localStorage, idbStorage, "");
      // Its unsaved edits go with it, so leaving must not ask about them.
      Object.assign(frame.current?.contentWindow ?? {}, { __TIDDLY_WIKI_DELETED__: true });
      go(browserWikiUrl(next?.id ?? UNSAVED), true);
    } catch (error) {
      console.error("[tiddly] could not delete the wiki", error);
      setDeleting({ name, state: "failed" });
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() && !taken) create();
            }}
          >
            <DialogHeader>
              <DialogTitle>New wiki</DialogTitle>
            </DialogHeader>
            <label htmlFor="new-wiki-name" className="grid gap-2 text-sm font-medium">
              Name
              <Input
                id="new-wiki-name"
                className="max-sm:h-11"
                autoFocus
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
              />
            </label>
            <p className="text-sm text-muted-foreground">
              The wiki is kept in this browser until you save it to your account.
            </p>
            {taken && (
              <p role="alert" className="text-sm text-destructive">
                You already have a wiki with this name.
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" className="max-sm:h-11" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" className="max-sm:h-11" disabled={!name.trim() || taken}>
                Create wiki
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={!!deleting}
        onOpenChange={(next) => {
          if (!next && deleting?.state !== "busy") setDeleting(undefined);
        }}
      >
        {deleting && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete “{deleting.name}”?</AlertDialogTitle>
              <AlertDialogDescription>
                Its notes are kept only in this browser. You cannot get them back.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleting.state === "failed" && (
              <p role="alert" className="text-sm text-destructive">
                The wiki could not be deleted. Try again.
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel className="max-sm:h-11" disabled={deleting.state === "busy"}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                className="max-sm:h-11"
                disabled={deleting.state === "busy"}
                onClick={(event) => {
                  event.preventDefault();
                  void remove(deleting.name);
                }}
              >
                {deleting.state === "busy" ? "Deleting…" : "Delete wiki"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </>
  );
};
