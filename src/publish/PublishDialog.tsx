import { useEffect, useState } from "react";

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
import type { PublishMode, PublishOptions, PublishResult } from "./client";
import type { PublishedWiki } from "./deps";
import type { Selection } from "./site";

export type PublishProgress = { step: "building" | "uploading" | "finishing"; done?: number; total?: number };

export interface PublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  signedIn: boolean;
  username: string | null;
  defaultSlug: string;
  published: PublishedWiki[];
  selection: Selection | null;
  progress: PublishProgress | null;
  result: PublishResult | null;
  error: string | null;
  onSignIn: () => void;
  onClaim: (name: string) => Promise<void>;
  onPreview: (excludeTags: string[]) => void;
  onPublish: (options: PublishOptions) => Promise<void>;
  onUnpublish: (slug: string) => Promise<void>;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ORIGIN = "pub.tiddly.app";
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
          value={name}
          onChange={(e) => setName(e.target.value.toLowerCase())}
          autoComplete="off"
        />
      </Field>
      <p className="text-xs opacity-70">3–30 lowercase letters, digits and single hyphens.</p>
      <Button type="submit" disabled={!valid}>
        Claim
      </Button>
    </form>
  );
};

export const PublishDialog = (props: PublishDialogProps) => {
  const { username, selection, progress, published } = props;
  const [slug, setSlug] = useState(props.defaultSlug);
  const [mode, setMode] = useState<PublishMode>("static");
  const [tagText, setTagText] = useState("private");
  const [confirm, setConfirm] = useState<string | null>(null);
  useEffect(() => setSlug(props.defaultSlug), [props.defaultSlug]);
  const busy = progress !== null;
  const slugValid = NAME.test(slug) && slug.length <= 64;

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Publish to the web</DialogTitle>
          <DialogDescription>
            Anyone with the link can read a published wiki, and search engines can find it.
          </DialogDescription>
        </DialogHeader>

        {!props.signedIn ? (
          <Button onClick={props.onSignIn}>Sign in to publish</Button>
        ) : !username ? (
          <ClaimUsername onClaim={props.onClaim} />
        ) : (
          <div className="grid gap-4">
            <Field id="publish-slug" label="Address">
              <Input
                id="publish-slug"
                value={slug}
                disabled={busy}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
              />
              <span className="text-xs opacity-70">
                {ORIGIN}/{username}/{slug || "…"}/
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

            <Field id="publish-tags" label="Leave out tiddlers tagged">
              <Input
                id="publish-tags"
                value={tagText}
                disabled={busy}
                onChange={(e) => {
                  setTagText(e.target.value);
                  props.onPreview(parseTags(e.target.value));
                }}
              />
            </Field>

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
              <p className="text-sm">
                Live at{" "}
                <a href={props.result.url} target="_blank" rel="noreferrer" className="underline">
                  {props.result.url}
                </a>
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
              disabled={busy || !slugValid}
              onClick={() => void props.onPublish({ slug, mode, excludeTags: parseTags(tagText) })}
            >
              {published.some((w) => w.slug === slug) ? "Republish" : "Publish"}
            </Button>

            {published.length > 0 && (
              <div className="grid gap-2 border-t pt-3">
                <p className="text-sm font-medium">Your published wikis</p>
                <ul className="grid gap-1 text-sm">
                  {published.map((w) => (
                    <li key={w.slug} className="flex items-center justify-between gap-2">
                      <span>
                        {ORIGIN}/{username}/{w.slug}/{" "}
                        <span className="opacity-70">({w.mode === "static" ? "pages" : "interactive"})</span>
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        aria-label={`Unpublish ${w.slug}`}
                        onClick={() => setConfirm(w.slug)}
                      >
                        Unpublish
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Unpublish {confirm}?</AlertDialogTitle>
              <AlertDialogDescription>
                {ORIGIN}/{username}/{confirm}/ stops working. Your wiki on this device is not changed.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => confirm && void props.onUnpublish(confirm)}>
                Unpublish
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
};
