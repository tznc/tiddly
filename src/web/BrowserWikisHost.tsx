import { type RefObject, useEffect, useState } from "react";

import { Button } from "../components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../components/dialog";
import { Input } from "../components/input";
import { addBrowserWiki, browserWikis, browserWikiUrl } from "./browser-wikis";
import { isBrowserWiki } from "./open-wiki";

/** Web only: gives the wiki switcher in the iframe this browser's wikis
 * (`tiddly:wiki-list`, on `tiddly:request-wikis`), opens the one it picks
 * (`tiddly:open-wiki`), and asks for a name on New wiki… (`tiddly:new-wiki`). */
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

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const type = event.data?.type;
      if (type === "tiddly:request-wikis") {
        frame.current?.contentWindow?.postMessage(
          { type: "tiddly:wiki-list", activeId, wikis: browserWikis(localStorage) },
          "*",
        );
      } else if (type === "tiddly:open-wiki") {
        // Only a wiki on this browser's list: the id becomes an address.
        const id = event.data.id;
        if (typeof id === "string" && isBrowserWiki(id) && browserWikis(localStorage).some((w) => w.id === id))
          go(browserWikiUrl(id));
      } else if (type === "tiddly:new-wiki") {
        setName("");
        setOpen(true);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [activeId, go]);

  const create = () => {
    setOpen(false);
    go(browserWikiUrl(addBrowserWiki(localStorage, name)));
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <DialogHeader>
            <DialogTitle>New wiki</DialogTitle>
          </DialogHeader>
          <label htmlFor="new-wiki-name" className="grid gap-2 text-sm font-medium">
            Name
            <Input id="new-wiki-name" autoFocus value={name} onChange={(e) => setName(e.currentTarget.value)} />
          </label>
          <p className="text-sm text-muted-foreground">The wiki is kept in this browser until you save it to your account.</p>
          <DialogFooter>
            <Button type="submit">Create</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
