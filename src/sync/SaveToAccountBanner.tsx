import { useEffect } from "react";

import { Button } from "../components/button";
import { syncJoin } from "../lib/api";
import { openedWiki, shouldJoin, UNSAVED } from "../web/open-wiki";
import { useSync } from "./SyncProvider";

/** Web only: the browser wiki is kept in IndexedDB until it syncs to an
 * account; an account wiki opened here needs a sign-in first. Hidden until
 * the sync status is known (`undefined`) and once linked. */
export const SaveToAccountBanner = ({
  linkedWikiId,
  accountWiki = false,
  onSave,
}: {
  linkedWikiId: string | null | undefined;
  accountWiki?: boolean;
  onSave: () => void;
}) =>
  linkedWikiId === null ? (
    <div
      role="status"
      className="flex items-center justify-between gap-4 border-b border-border bg-muted px-4 py-2 text-sm"
    >
      <span>
        {accountWiki
          ? "Connect this browser to your account to open this wiki."
          : "This wiki is saved in this browser only."}
      </span>
      <Button size="sm" onClick={onSave}>
        {accountWiki ? "Connect" : "Save to account"}
      </Button>
    </div>
  ) : null;

/** The banner for the open wiki; opens the sync panel (SyncPanelHost). */
export const SaveToAccount = () => {
  const sync = useSync();
  const status = sync?.state.status ?? null;
  const join = import.meta.env.MODE === "web" && shouldJoin(openedWiki.id, status);

  useEffect(() => {
    if (!join || !sync) return;
    syncJoin(openedWiki.id).then(sync.driver.requestNow, (error: unknown) =>
      console.error("[tiddly] sync: could not open the account wiki", error),
    );
  }, [join]);

  if (import.meta.env.MODE !== "web" || !sync || join) return null;
  return (
    <SaveToAccountBanner
      linkedWikiId={status ? status.linkedWikiId : undefined}
      accountWiki={openedWiki.id !== UNSAVED}
      onSave={() => window.postMessage({ type: "tiddly:open-sync" }, "*")}
    />
  );
};
