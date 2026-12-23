import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";

import { publishTiddlers, publishUploadProgress } from "../lib/api";
import { supabase } from "../sync/auth";
import { claimUsername, publishWiki, unpublishWiki, type PublishOptions } from "./client";
import { listPublished, type PublishedWiki, supabasePublishDeps } from "./deps";
import { PublishDialog, type PublishProgress } from "./PublishDialog";
import { pageSlugs, type Fields } from "./site";

/** Emitted by the native File > Publish… menu item. */
export const OPEN_PUBLISH_EVENT = "open-publish";

const wikiIframe = () => document.querySelector<HTMLIFrameElement>('iframe[title="TiddlyWiki"]');
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const slugFor = (tiddlers: Fields[]) => {
  const title = tiddlers.find((t) => t.title === "$:/SiteTitle")?.text?.trim() || "wiki";
  return (
    pageSlugs([title])
      .get(title)!
      .replace(/[^a-z0-9-]/g, "") || "wiki"
  );
};

/** Binds the publish dialog to Supabase, the publish client and the open wiki. */
export const PublishHost = () => {
  const [open, setOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [published, setPublished] = useState<PublishedWiki[]>([]);
  const [tiddlers, setTiddlers] = useState<Fields[] | null>(null);
  const [defaultSlug, setDefaultSlug] = useState("wiki");
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unlisten = listen(OPEN_PUBLISH_EVENT, () => setOpen(true));
    // The wiki iframe can ask for it too.
    const onMessage = (event: MessageEvent) => event.data?.type === "tiddly:open-publish" && setOpen(true);
    window.addEventListener("message", onMessage);
    return () => {
      void unlisten.then((fn) => fn());
      window.removeEventListener("message", onMessage);
    };
  }, []);

  const deps = supabase ? supabasePublishDeps(supabase, wikiIframe) : null;

  const refresh = useCallback(async () => {
    if (!supabase || !deps) return;
    const { data } = await supabase.auth.getSession();
    setSignedIn(Boolean(data.session));
    if (!data.session) return;
    setUsername(await deps.username());
    setPublished(await listPublished(supabase));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setResult(null);
    setError(null);
    setTiddlers(null);
    refresh().catch((e) => setError(message(e)));
    publishTiddlers().then(
      (all) => {
        if (!current) return;
        setTiddlers(all);
        setDefaultSlug(slugFor(all));
      },
      (e) => setError(message(e)),
    );
    return () => {
      current = false;
    };
  }, [open, refresh]);

  if (!supabase || !deps) return null;

  const run = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(message(e));
    }
  };

  const onPublish = (options: PublishOptions) =>
    run(async () => {
      setResult(null);
      setProgress({ step: "building" });
      // Upload progress lives in Rust; poll it while files go up.
      let uploading = false;
      const timer = setInterval(() => {
        if (!uploading) return;
        void publishUploadProgress().then(
          (p) => p.total && setProgress({ step: "uploading", ...p }),
          () => {},
        );
      }, 300);
      try {
        // Upload the tiddlers the preview lists, not whatever the wiki holds by now.
        const previewed = { ...deps, tiddlers: () => Promise.resolve(tiddlers ?? []) };
        const url = await publishWiki(previewed, options, ({ step }) => {
          uploading = step === "uploading";
          setProgress({ step });
        });
        setResult(url);
        setPublished(await listPublished(supabase!));
      } finally {
        clearInterval(timer);
        setProgress(null);
      }
    });

  return (
    <PublishDialog
      open={open}
      onOpenChange={setOpen}
      signedIn={signedIn}
      username={username}
      defaultSlug={defaultSlug}
      published={published}
      tiddlers={tiddlers}
      progress={progress}
      result={result}
      error={error}
      onSignIn={() => {
        setOpen(false);
        window.postMessage({ type: "tiddly:open-sync" }, "*");
      }}
      onClaim={(name) => run(async () => setUsername(await claimUsername(deps, name)))}
      onPublish={onPublish}
      onUnpublish={(slug) =>
        run(async () => {
          await unpublishWiki(deps, slug);
          setPublished(await listPublished(supabase!));
        })
      }
    />
  );
};
