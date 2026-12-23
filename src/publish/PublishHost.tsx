import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";

import { publishTiddlers, publishUploadProgress, subwikiList } from "../lib/api";
import { supabase } from "../sync/auth";
import { addressFor } from "./address";
import { claimUsername, publishWiki, unpublishWiki, type PublishOptions, type PublishResult } from "./client";
import { listPublished, type PublishedWiki, supabasePublishDeps } from "./deps";
import { PublishDialog, type PublishProgress, type WikiSnapshot } from "./PublishDialog";
import { defaultHome, type Fields } from "./site";

/** Emitted by the native File > Publish… menu item. */
export const OPEN_PUBLISH_EVENT = "open-publish";

const wikiIframe = () => document.querySelector<HTMLIFrameElement>('iframe[aria-label="TiddlyWiki"]');
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The open sub wiki's name, or the main wiki's title. */
const openWikiName = async (tiddlers: Fields[]) => {
  const { activeSubwikiId, subwikis } = await subwikiList();
  const subwiki = subwikis.find((w) => w.id === activeSubwikiId);
  return subwiki?.name ?? tiddlers.find((t) => t.title === "$:/SiteTitle")?.text?.trim() ?? "";
};

/** Binds the publish dialog to Supabase, the publish client and the open wiki. */
export const PublishHost = () => {
  const [open, setOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [published, setPublished] = useState<PublishedWiki[]>([]);
  const [snapshot, setSnapshot] = useState<WikiSnapshot | null>(null);
  const [wikiName, setWikiName] = useState("");
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  const [result, setResult] = useState<PublishResult | null>(null);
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
    if (!open || !deps) return;
    let current = true;
    setResult(null);
    setError(null);
    setSnapshot(null);
    refresh().catch((e) => setError(message(e)));
    publishTiddlers()
      .then(async (tiddlers) => {
        const name = await openWikiName(tiddlers);
        if (!current) return;
        const tw = deps.tw();
        setWikiName(name);
        setSnapshot({ tiddlers, defaultHome: (included) => defaultHome(tw, tiddlers, included) });
      })
      .catch((e) => current && setError(message(e)));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        const previewed = { ...deps, tiddlers: () => Promise.resolve(snapshot?.tiddlers ?? []) };
        const done = await publishWiki(previewed, options, ({ step }) => {
          uploading = step === "uploading";
          setProgress({ step });
        });
        setResult(done);
      } finally {
        clearInterval(timer);
        setProgress(null);
        // After a failure too: the address is taken, but nothing is live there yet.
        await listPublished(supabase!).then(setPublished, () => {});
      }
    });

  return (
    <PublishDialog
      open={open}
      onOpenChange={setOpen}
      signedIn={signedIn}
      username={username}
      wikiName={wikiName}
      defaultSlug={addressFor(wikiName)}
      published={published}
      snapshot={snapshot}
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
