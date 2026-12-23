import { type MouseEvent, useEffect, useState } from "react";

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
import { approvePlugin, pluginReview, twPutTiddler } from "./lib/api";
import { THEME_TIDDLER_TITLE } from "./wiki/theme-mode";
import { summarizePack } from "./lib/plugin-review";
import { validatePack } from "./wiki/template-src/plugin-validate";

interface PluginReviewDialogProps {
  /** Title of the pending pack to review, or null when closed. */
  title: string | null;
  onClose: () => void;
  /** Called after the pack is approved; the wiki must reboot to load it. */
  onApproved: () => void;
}

const TitleList = ({ heading, titles }: { heading: string; titles: string[] }) =>
  titles.length === 0 ? null : (
    <section className="flex flex-col gap-1">
      <h4 className="text-xs font-medium text-muted-foreground">{heading}</h4>
      <ul className="m-0 max-h-32 list-none space-y-1 overflow-y-auto rounded-md border border-border bg-muted/50 p-2 font-mono text-xs">
        {titles.map((title) => (
          <li key={title} className="break-all">
            {title}
          </li>
        ))}
      </ul>
    </section>
  );

/** What the dialog shows of a pack, and the hash that approves exactly that content. */
const readReview = async (title: string) => {
  const { fields, hash } = await pluginReview(title);
  return {
    hash,
    summary: summarizePack(fields),
    risks: validatePack(fields, []).risks,
    isTheme: fields["plugin-type"] === "theme",
  };
};

type Review = Awaited<ReturnType<typeof readReview>>;

/** Shows what a pending plugin pack contains and approves the content it shows. */
const PluginReviewDialog = ({ title, onClose, onApproved }: PluginReviewDialogProps) => {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReview(null);
    setError(null);
    if (!title) return;
    let cancelled = false;
    readReview(title)
      .then((next) => !cancelled && setReview(next))
      .catch((err) => !cancelled && setError(String(err)));
    return () => {
      cancelled = true;
    };
  }, [title]);

  const approve = async (event: MouseEvent) => {
    // Keep the dialog open until the approval is saved, then close it ourselves.
    event.preventDefault();
    // The second click of a double-click could land on a new version that just appeared.
    if (!title || !review || event.detail > 1) return;
    try {
      await approvePlugin(title, review.hash);
      // An approved theme is used at once, so the reload shows it.
      if (review.isTheme) await twPutTiddler(THEME_TIDDLER_TITLE, { title: THEME_TIDDLER_TITLE, text: title });
      onApproved();
      onClose();
    } catch (err) {
      const latest = await readReview(title).catch(() => null);
      if (!latest || latest.hash === review.hash) {
        setError(String(err));
        return;
      }
      setReview(latest);
      setError(
        "This plugin changed while you were reviewing it, so it was not approved. Check the new version above before you approve it.",
      );
    }
  };

  const { summary = null, risks = [] } = review ?? {};
  const name = summary?.name ?? title ?? "";
  return (
    <AlertDialog open={title !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto wrap-anywhere">
        <AlertDialogHeader>
          <AlertDialogTitle>Review {name}</AlertDialogTitle>
          <AlertDialogDescription>
            {summary?.modules.length
              ? "This plugin contains JavaScript. Once approved it runs inside your wiki with the same access as the app, so it can run code on your computer. Approve it only if you trust where it came from."
              : "This plugin has no JavaScript. It can change how your wiki looks and add wikitext."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {summary && (
          <div className="flex flex-col gap-3 text-sm">
            {summary.description && <p className="m-0">{summary.description}</p>}
            {summary.error && <p className="m-0 text-destructive">{summary.error}</p>}
            {risks.length > 0 && (
              <section className="flex flex-col gap-1">
                <h4 className="text-xs font-medium text-destructive">What its code can reach</h4>
                <ul className="m-0 list-disc space-y-1 pl-5 text-xs">
                  {risks.map((risk) => (
                    <li key={`${risk.tiddler}:${risk.message}`}>
                      {risk.message} <span className="font-mono text-muted-foreground">{risk.tiddler}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <TitleList heading="JavaScript modules" titles={summary.modules} />
            <TitleList heading="Replaces tiddlers from other plugins" titles={summary.overrides} />
            <TitleList heading="Content and styles" titles={summary.content} />
          </div>
        )}
        {/* Next to the buttons: the top of a long review is scrolled out of view there. */}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Not now</AlertDialogCancel>
          <AlertDialogAction disabled={!summary || summary.error !== null} onClick={approve}>
            Approve and reload
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default PluginReviewDialog;
