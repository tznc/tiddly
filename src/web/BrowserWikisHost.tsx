import { type RefObject, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "../components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../components/dialog";
import { Input } from "../components/input";
import { leaveWiki } from "../lib/leave-wiki";
import { addBrowserWiki, browserWikis, browserWikiUrl, listedWikis, renameBrowserWiki } from "./browser-wikis";
import { idbStorage } from "./wiki-storage";

/** Web only: gives the wiki switcher in the iframe this browser's wikis
 * (`tiddly:wiki-list`, on `tiddly:request-wikis`), opens the one it picks
 * (`tiddly:open-wiki`), asks for a name on New wiki… (`tiddly:new-wiki`), and
 * keeps the open wiki's name on the list (`tiddly:wiki-title`). */
export const BrowserWikisHost = ({
  frame,
  activeId,
  go,
}: {
  frame: RefObject<HTMLIFrameElement | null>;
  activeId: string;
  go: (url: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  /** Opens a wiki once the open one has saved its last changes. */
  const leaveFor = (url: () => string) =>
    leaveWiki(frame.current, async () => go(url())).catch((reason: unknown) => {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const type = event.data?.type;
      if (type === "tiddly:request-wikis") {
        void listedWikis(localStorage, idbStorage, activeId).then((wikis) =>
          frame.current?.contentWindow?.postMessage({ type: "tiddly:wiki-list", activeId, wikis }, "*"),
        );
      } else if (type === "tiddly:wiki-title") {
        renameBrowserWiki(localStorage, activeId, String(event.data.title));
      } else if (type === "tiddly:open-wiki") {
        // Only a wiki on this browser's list: the id becomes an address.
        const id = event.data.id;
        if (browserWikis(localStorage).some((w) => w.id === id)) void leaveFor(() => browserWikiUrl(id));
      } else if (type === "tiddly:new-wiki") {
        setName("");
        setOpen(true);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [activeId, go]);

  const taken = open && browserWikis(localStorage).some((w) => w.name.toLowerCase() === name.trim().toLowerCase());
  const create = () => {
    setOpen(false);
    void leaveFor(() => browserWikiUrl(addBrowserWiki(localStorage, name)));
  };

  return (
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
  );
};
