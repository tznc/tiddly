import { Button } from "../components/button";
import { useSync } from "./SyncProvider";

/** Web only: the browser wiki is kept in IndexedDB until it syncs to an
 * account. Hidden until the sync status is known (`undefined`) and once linked. */
export const SaveToAccountBanner = ({
  linkedWikiId,
  onSave,
}: {
  linkedWikiId: string | null | undefined;
  onSave: () => void;
}) =>
  linkedWikiId === null ? (
    <div role="status" className="flex items-center justify-between gap-4 border-b border-border bg-muted px-4 py-2 text-sm">
      <span>This wiki is saved in this browser only.</span>
      <Button size="sm" onClick={onSave}>
        Save to account
      </Button>
    </div>
  ) : null;

/** The banner for the open wiki; opens the sync panel (SyncPanelHost). */
export const SaveToAccount = () => {
  const sync = useSync();
  if (import.meta.env.MODE !== "web" || !sync) return null;
  return (
    <SaveToAccountBanner
      linkedWikiId={sync.state.status ? sync.state.status.linkedWikiId : undefined}
      onSave={() => window.postMessage({ type: "tiddly:open-sync" }, "*")}
    />
  );
};
