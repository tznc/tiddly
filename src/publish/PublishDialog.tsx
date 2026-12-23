import { useLayoutEffect, useMemo, useState } from "react";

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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/dialog";
import { Input } from "../components/input";
import { RadioGroup, RadioGroupItem } from "../components/radio-group";
import { addressProblem } from "./address";
import type { PublishMode, PublishOptions, PublishResult } from "./client";
import type { PublishedWiki } from "./deps";
import { type Fields, selectTiddlers } from "./site";

export type PublishProgress = { step: "building" | "uploading" | "finishing"; done?: number; total?: number };

export type WikiSnapshot = {
  tiddlers: Fields[];
  /** The home page until the user picks one; "" for the list of all tiddlers. */
  defaultHome: (included: string[]) => string;
};

export interface PublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  signedIn: boolean;
  username: string | null;
  wikiName: string;
  defaultSlug: string;
  /** What this wiki was last published with; null the first time. */
  saved: PublishOptions | null;
  /** Addresses that this wiki published to, from this device. */
  ownSlugs: string[];
  /** Set while the dialog asks about replacing a site; `madeBy` names the wiki it came from, if known. */
  conflict: { slug: string; madeBy?: string } | null;
  published: PublishedWiki[];
  /** The wiki as it was when the dialog opened; null while it loads. */
  snapshot: WikiSnapshot | null;
  progress: PublishProgress | null;
  result: PublishResult | null;
  error: string | null;
  onSignIn: () => void;
  onClaim: (name: string) => Promise<void>;
  onPublish: (options: PublishOptions) => Promise<void>;
  onUnpublish: (slug: string) => Promise<void>;
  onReplace: () => void;
  onKeep: () => void;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ORIGIN = "pub.tiddly.app";
/** Big enough for a finger on a phone. */
const TOUCH = "max-sm:h-11";
const parseTags = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

const progressText = (p: PublishProgress) =>
  p.step === "building"
    ? "Building the site…"
    : p.step === "uploading"
      ? p.total
        ? `Uploading ${p.done ?? 0} of ${p.total} files…`
        : "Uploading…"
      : "Going live…";

const Field = ({ id, label, children }: { id: string; label: string; children: React.ReactNode }) => (
  <div className="grid gap-1.5">
    <label htmlFor={id} className="text-sm font-medium">
      {label}
    </label>
    {children}
  </div>
);

const ClaimUsername = ({ onClaim }: { onClaim: (name: string) => Promise<void> }) => {
  const [name, setName] = useState("");
  const valid = NAME.test(name) && name.length >= 3 && name.length <= 30;
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void onClaim(name);
      }}
    >
      <p className="text-sm">Pick a username. Your wikis will live at {ORIGIN}/&lt;username&gt;/.</p>
      <Field id="publish-username" label="Username">
        <Input
          id="publish-username"
          className={TOUCH}
          value={name}
          onChange={(e) => setName(e.target.value.toLowerCase())}
          autoComplete="off"
        />
      </Field>
      <p className="text-xs opacity-70">3–30 lowercase letters, digits and single hyphens.</p>
      <Button type="submit" className={TOUCH} disabled={!valid}>
        Claim
      </Button>
    </form>
  );
};

const CopyLink = ({ url, name }: { url: string; name: string }) => {
  const [label, setLabel] = useState("Copy link");
  const copy = () =>
    navigator.clipboard.writeText(url).then(
      () => setLabel("Copied"),
      () => setLabel("Copy failed"),
    );
  return (
    <Button variant="outline" size="sm" className={TOUCH} aria-label={`${label}: ${name}`} onClick={() => void copy()}>
      {label}
    </Button>
  );
};

export const PublishDialog = (props: PublishDialogProps) => {
  const { username, snapshot, progress, published, saved, conflict } = props;
  const [slug, setSlug] = useState(props.defaultSlug);
  const [mode, setMode] = useState<PublishMode>("static");
  const [tagText, setTagText] = useState("private");
  const [chosenHome, setChosenHome] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<PublishedWiki | null>(null);
  // What was typed stays when the dialog opens again, unless another wiki is open by then.
  // Before the paint, so it cannot replace what is typed into the fields once they show.
  useLayoutEffect(() => {
    setSlug(saved?.slug ?? props.defaultSlug);
    setMode(saved?.mode ?? "static");
    setTagText(saved?.excludeTags.join(", ") ?? "private");
    setChosenHome(saved?.home ?? null);
  }, [saved, props.defaultSlug]);
  const selection = useMemo(
    () => snapshot && selectTiddlers(snapshot.tiddlers, parseTags(tagText)),
    [snapshot, tagText],
  );
  const defaultHome = useMemo(
    () => (snapshot && selection ? snapshot.defaultHome(selection.included) : ""),
    [snapshot, selection],
  );
  const busy = progress !== null;
  const slugProblem = addressProblem(slug);
  const homes = ["", ...(selection?.included ?? [])];
  const home = chosenHome !== null && homes.includes(chosenHome) ? chosenHome : defaultHome;

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Publish to the web</DialogTitle>
          <DialogDescription>
            This makes <strong>{props.wikiName || "this wiki"}</strong> public. Anyone with the link can read it, and
            search engines can find it.
          </DialogDescription>
        </DialogHeader>

        {!props.signedIn ? (
          <Button className={TOUCH} onClick={props.onSignIn}>
            Sign in to publish
          </Button>
        ) : !username ? (
          <ClaimUsername onClaim={props.onClaim} />
        ) : (
          <div className="grid gap-4">
            <Field id="publish-slug" label="Address">
              <Input
                id="publish-slug"
                className={TOUCH}
                value={slug}
                disabled={busy}
                aria-invalid={slugProblem !== null}
                aria-describedby="publish-slug-help"
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
              />
              <span
                id="publish-slug-help"
                className={slugProblem ? "text-xs text-destructive" : "text-xs break-all opacity-70"}
              >
                {slugProblem ?? `${ORIGIN}/${username}/${slug}/`}
              </span>
            </Field>

            <RadioGroup
              value={mode}
              onValueChange={(v) => setMode(v as PublishMode)}
              disabled={busy}
              aria-label="Format"
            >
              <label className="flex items-start gap-2 text-sm">
                <RadioGroupItem value="static" aria-label="Pages" className="mt-1" />
                <span>
                  <span className="font-medium">Pages</span> — one page per tiddler. Best for search engines.
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <RadioGroupItem value="interactive" aria-label="Interactive TiddlyWiki" className="mt-1" />
                <span>
                  <span className="font-medium">Interactive TiddlyWiki</span> — a single page that works like the app.
                </span>
              </label>
            </RadioGroup>

            <Field id="publish-home" label="Home page">
              <select
                id="publish-home"
                className={`h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-base outline-none md:text-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 ${TOUCH}`}
                value={home}
                disabled={busy}
                onChange={(e) => setChosenHome(e.target.value)}
              >
                {homes.map((title) => (
                  <option key={title} value={title}>
                    {title || "A list of all tiddlers"}
                  </option>
                ))}
              </select>
            </Field>

            <Field id="publish-tags" label="Leave out tiddlers tagged">
              <Input
                id="publish-tags"
                className={TOUCH}
                value={tagText}
                disabled={busy || !selection}
                onChange={(e) => setTagText(e.target.value)}
              />
            </Field>

            {!selection && !props.error && <p className="text-sm">Reading your tiddlers…</p>}
            {selection && (
              <div className="grid gap-2 rounded-md border p-3 text-sm">
                <p className="font-medium">
                  {selection.included.length} {selection.included.length === 1 ? "tiddler" : "tiddlers"} will be public
                </p>
                <ul aria-label="Will be public" className="max-h-40 overflow-y-auto pl-4 list-disc">
                  {selection.included.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
                {selection.images.length > 0 && <p>An image is public only if one of these tiddlers shows it.</p>}
                <details>
                  <summary className="cursor-pointer opacity-80">{selection.excluded.length} left out</summary>
                  <ul aria-label="Left out" className="max-h-32 overflow-y-auto pl-4 list-disc opacity-80">
                    {selection.excluded.map((t) => (
                      <li key={t.title}>
                        {t.title} — {t.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            )}

            {props.error && (
              <p role="alert" className="text-sm text-red-600">
                {props.error}
              </p>
            )}
            {progress && <p className="text-sm">{progressText(progress)}</p>}
            {props.result && !busy && (
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 break-all">
                  Live at{" "}
                  <a href={props.result.url} target="_blank" rel="noreferrer" className="underline">
                    {props.result.url}
                  </a>
                </span>
                <CopyLink key={props.result.url} url={props.result.url} name={props.result.url.split("/").at(-2)!} />
              </p>
            )}
            {props.result && !busy && props.result.appOnly.length > 0 && (
              <div className="grid gap-2 rounded-md border p-3 text-sm">
                <p>Some parts only work in the app. The site shows a short note in their place on:</p>
                <ul aria-label="Have a note on the site" className="max-h-32 overflow-y-auto pl-4 list-disc">
                  {props.result.appOnly.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            )}

            <Button
              className={TOUCH}
              disabled={busy || !selection || slugProblem !== null}
              onClick={() => void props.onPublish({ slug, mode, excludeTags: parseTags(tagText), home })}
            >
              {props.ownSlugs.includes(slug) && published.some((w) => w.slug === slug && w.live)
                ? "Republish"
                : "Publish"}
            </Button>

            {published.length > 0 && (
              <div className="grid gap-2 border-t pt-3">
                <p className="text-sm font-medium">Your published wikis</p>
                <ul className="grid gap-3 text-sm sm:gap-1">
                  {published.map((w) => {
                    const address = `${ORIGIN}/${username}/${w.slug}/`;
                    return (
                      <li key={w.slug} className="flex flex-wrap items-center justify-end gap-2">
                        <span className="min-w-0 flex-1 basis-56 break-all">
                          {w.live ? (
                            <a href={`https://${address}`} target="_blank" rel="noreferrer" className="underline">
                              {address}
                            </a>
                          ) : (
                            address
                          )}
                          <span className="block break-normal opacity-70">
                            {!w.live
                              ? "Not live yet. The upload did not finish, so publish again."
                              : w.mode === "static"
                                ? "Pages"
                                : "Interactive TiddlyWiki"}
                          </span>
                        </span>
                        {w.live && <CopyLink url={`https://${address}`} name={w.slug} />}
                        <Button
                          variant="outline"
                          size="sm"
                          className={TOUCH}
                          disabled={busy}
                          aria-label={`${w.live ? "Unpublish" : "Remove"} ${w.slug}`}
                          onClick={() => setConfirm(w)}
                        >
                          {w.live ? "Unpublish" : "Remove"}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}

        <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {confirm?.live ? "Unpublish" : "Remove"} {confirm?.slug}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                {confirm?.live ? `${ORIGIN}/${username}/${confirm.slug}/ stops working.` : "Nothing is online there."}{" "}
                Your wiki on this device is not changed.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className={TOUCH}>Cancel</AlertDialogCancel>
              <AlertDialogAction className={TOUCH} onClick={() => confirm && void props.onUnpublish(confirm.slug)}>
                {confirm?.live ? "Unpublish" : "Remove"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={conflict !== null} onOpenChange={(o) => !o && props.onKeep()}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Replace the site at {conflict?.slug}?</AlertDialogTitle>
              <AlertDialogDescription>
                {ORIGIN}/{username}/{conflict?.slug}/ is already live.{" "}
                {conflict?.madeBy
                  ? `It was published from another wiki, ${conflict.madeBy}.`
                  : `It was not published from ${props.wikiName || "this wiki"} on this device.`}{" "}
                To keep it, cancel and choose another address.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className={TOUCH}>Cancel</AlertDialogCancel>
              <AlertDialogAction className={TOUCH} onClick={props.onReplace}>
                Replace site
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
};
