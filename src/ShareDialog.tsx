/** Share to Tiddly: asks what to do with a page that another app shared, then tells the wiki. */
import { useEffect, useState } from "react";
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
} from "./components/alert-dialog";
import { type Share, useShareLinks } from "./deep-link";
import { isFeatureEnabled } from "./lib/feature-flags";
import { onWikiMessage, wikiIframe } from "./wiki/plugins/lib/messages";

export type ShareAction = "open" | "save";

/** Kept until the wiki takes it: the link that starts the app comes before the wiki has booted. */
let waiting: ({ action: ShareAction } & Share) | null = null;

const deliver = () => {
  if (waiting) wikiIframe()?.contentWindow?.postMessage({ type: "tiddly:share", ...waiting }, "*");
};

export const ShareDialog = () => {
  const [share, setShare] = useState<Share | null>(null);

  useShareLinks((next) => {
    if (!isFeatureEnabled("browser")) {
      toast.info("To add shared pages, turn on Web browser in Settings > Feature preview.");
    } else if (!next.url) toast.error("Only web pages can be shared with Tiddly.");
    else setShare(next);
  });

  useEffect(
    () =>
      onWikiMessage(({ type }) => {
        if (type === "tiddly:request-share") deliver();
        if (type === "tiddly:share-taken") waiting = null;
      }),
    [],
  );

  const choose = (action: ShareAction) => () => {
    if (share) waiting = { action, ...share };
    setShare(null);
    deliver();
  };

  // Any web page can open a tiddly://share link, so nothing opens or is written before this.
  return (
    <AlertDialog open={share !== null} onOpenChange={(open) => !open && setShare(null)}>
      <AlertDialogContent className="wrap-anywhere">
        <AlertDialogHeader>
          <AlertDialogTitle>Add this page to your wiki?</AlertDialogTitle>
          <AlertDialogDescription>
            {share?.title && <span className="block font-medium text-foreground">{share.title}</span>}
            <span className="line-clamp-3">{share?.url}</span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {share?.text && (
          <blockquote className="m-0 line-clamp-6 border-l-2 border-border pl-3 text-sm">{share.text}</blockquote>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="outline" onClick={choose("save")}>
            Save as note
          </AlertDialogAction>
          <AlertDialogAction onClick={choose("open")}>Open page</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
