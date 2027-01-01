import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRightIcon } from "lucide-react";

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
import { Checkbox } from "./components/checkbox";
import { approvePlugin, pluginReview, twPutTiddler } from "./lib/api";
import { THEME_TIDDLER_TITLE } from "./wiki/theme-mode";
import { summarizePack } from "./lib/plugin-review";
import type { PluginReview } from "./lib/types";
import { SCAN_KINDS, type ScanFinding } from "./lib/plugin-scan/findings";
import { scanPlugin } from "./lib/plugin-scan/run";
import { PluginScanPlaces, PluginScanResult } from "./PluginScan";

interface PluginReviewDialogProps {
  /** Title of the pending pack to review, or null when closed. */
  title: string | null;
  onClose: () => void;
  /** Called before `onClose` when the user says no. Not called while an approval is being saved. */
  onDecline?: () => void;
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

/** Shows what a pending plugin pack contains and can do, and approves the content it shows. */
const PluginReviewDialog = ({ title, onClose, onDecline, onApproved }: PluginReviewDialogProps) => {
  const [review, setReview] = useState<PluginReview | null>(null);
  const [findings, setFindings] = useState<ScanFinding[] | null>(null);
  const [trusted, setTrusted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = useMemo(() => review && summarizePack(review.fields), [review]);
  const approving = useRef(false);
  const needsTrust = findings?.some(({ kind }) => SCAN_KINDS[kind].serious) ?? false;

  useEffect(() => {
    setReview(null);
    setError(null);
    if (!title) return;
    let cancelled = false;
    pluginReview(title)
      .then((next) => !cancelled && setReview(next))
      .catch((err) => !cancelled && setError(String(err)));
    return () => {
      cancelled = true;
    };
  }, [title]);

  useEffect(() => {
    setFindings(null);
    setTrusted(false);
    if (!review) return;
    let cancelled = false;
    scanPlugin(review.fields).then((next) => !cancelled && setFindings(next));
    return () => {
      cancelled = true;
    };
  }, [review]);

  const approve = async (event: MouseEvent) => {
    // Keep the dialog open until the approval is saved, then close it ourselves.
    event.preventDefault();
    // The second click of a double-click could land on a new version that just appeared.
    if (!title || !review || event.detail > 1) return;
    approving.current = true;
    try {
      await approvePlugin(title, review.hash);
      // An approved theme is used at once, so the reload shows it.
      if (review.fields["plugin-type"] === "theme")
        await twPutTiddler(THEME_TIDDLER_TITLE, { title: THEME_TIDDLER_TITLE, text: title });
      onApproved();
      onClose();
    } catch (err) {
      // The user said no in the app's own dialog, so the review just stays.
      if (String(err).startsWith("declined:")) return;
      const latest = await pluginReview(title).catch(() => null);
      if (!latest || latest.hash === review.hash) {
        setError(String(err));
        return;
      }
      setReview(latest);
      setError(
        "This plugin changed while you were reviewing it, so it was not approved. Check the new version above before you approve it.",
      );
    } finally {
      approving.current = false;
    }
  };

  const dismiss = (open: boolean) => {
    if (open) return;
    if (!approving.current) onDecline?.();
    onClose();
  };

  const name = summary?.name ?? title ?? "";
  const access =
    import.meta.env.MODE === "web"
      ? "it can read, change and delete your notes, use your Tiddly account and send your notes to other websites"
      : "it can run code on your computer";
  return (
    <AlertDialog open={title !== null} onOpenChange={dismiss}>
      <AlertDialogContent className="flex max-h-[calc(100dvh-1rem)] flex-col wrap-anywhere">
        <AlertDialogHeader>
          <AlertDialogTitle>Review {name}</AlertDialogTitle>
          <AlertDialogDescription>
            {summary?.modules.length
              ? `This plugin contains JavaScript. Once approved it runs inside your wiki with the same access as the app, so ${access}. Approve it only if you trust where it came from.`
              : "This plugin has no JavaScript. It can change how your wiki looks and add wikitext."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {summary && (
          <div className="flex min-h-24 flex-col gap-3 overflow-y-auto text-sm">
            {summary.description && <p className="m-0">{summary.description}</p>}
            {summary.error ? (
              <p className="m-0 text-destructive">{summary.error}</p>
            ) : (
              <PluginScanResult findings={findings} />
            )}
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                <ChevronRightIcon aria-hidden className="group-open:rotate-90" />
                Details
              </summary>
              <div className="flex flex-col gap-3">
                {findings && <PluginScanPlaces findings={findings} />}
                <TitleList heading="JavaScript modules" titles={summary.modules} />
                <TitleList heading="Replaces tiddlers from other plugins" titles={summary.overrides} />
                <TitleList heading="Content and styles" titles={summary.content} />
              </div>
            </details>
          </div>
        )}
        {/* Next to the buttons: the top of a long review is scrolled out of view there. */}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {needsTrust && !summary?.error && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
            <Checkbox checked={trusted} onCheckedChange={(checked) => setTrusted(checked === true)} />I understand and
            trust this plugin
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11 sm:min-h-0">Not now</AlertDialogCancel>
          <AlertDialogAction
            className="min-h-11 sm:min-h-0"
            disabled={!summary || summary.error !== null || !findings || (needsTrust && !trusted)}
            onClick={approve}
          >
            Approve and reload
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default PluginReviewDialog;
