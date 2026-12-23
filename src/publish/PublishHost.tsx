import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";

import { publishTiddlers, publishUploadProgress, subwikiList } from "../lib/api";
import { supabase } from "../sync/auth";
import { addressFor } from "./address";
import { claimUsername, publishWiki, unpublishWiki, type PublishOptions } from "./client";
import { listPublished, type PublishedWiki, supabasePublishDeps } from "./deps";
import { readMemory, updateMemory } from "./memory";
import { PublishDialog, type PublishProgress } from "./PublishDialog";
import { defaultHome, selectTiddlers, type Fields, type Selection } from "./site";

/** Emitted by the native File > Publish… menu item. */
export const OPEN_PUBLISH_EVENT = "open-publish";

const wikiIframe = () => document.querySelector<HTMLIFrameElement>('iframe[title="TiddlyWiki"]');
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The open sub wiki with its name, or the main wiki with its title. */
const openWiki = async (wikiId: string, tiddlers: Fields[]) => {
  const { activeSubwikiId, subwikis } = await subwikiList();
  const subwiki = subwikis.find((w) => w.id === activeSubwikiId);
  const name = subwiki?.name ?? tiddlers.find((t) => t.title === "$:/SiteTitle")?.text?.trim() ?? "";
  return { key: subwiki ? `${wikiId}/${subwiki.id}` : wikiId, name };
};

/** Binds the publish dialog to Supabase, the publish client and the open wiki. */
export const PublishHost = ({ wikiId }: { wikiId: string }) => {
  const [open, setOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [published, setPublished] = useState<PublishedWiki[]>([]);
  const [tiddlers, setTiddlers] = useState<Fields[]>([]);
  const [wiki, setWiki] = useState({ key: wikiId, name: "" });
  const [saved, setSaved] = useState<PublishOptions | null>(null);
  const [conflict, setConflict] = useState<{ options: PublishOptions; madeBy?: string } | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [home, setHome] = useState("");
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

  const preview = (all: Fields[], excludeTags: string[]) => {
    const next = selectTiddlers(all, excludeTags);
    setSelection(next);
    setHome(deps ? defaultHome(deps.tw(), all, next.included) : "");
  };

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setError(null);
    // The last list can be another sub wiki's, so nothing is published until this one is read.
    setSelection(null);
    refresh().catch((e) => setError(message(e)));
    publishTiddlers()
      .then(async (all) => {
        const opened = await openWiki(wikiId, all);
        const last = readMemory().wikis[opened.key] ?? null;
        setWiki(opened);
        setSaved(last);
        setTiddlers(all);
        preview(all, last?.excludeTags ?? ["private"]);
      })
      .catch((e) => setError(message(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, refresh]);

  if (!supabase || !deps) return null;

  const run = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setProgress(null);
    }
  };

  const onPublish = (options: PublishOptions, replace = false) =>
    run(async () => {
      setResult(null);
      setConflict(null);
      setProgress({ step: "building" });
      const site = `${username}/${options.slug}`;
      // Read again: another device can have published here since the dialog opened.
      const sites = await listPublished(supabase!);
      setPublished(sites);
      const owner = readMemory().sites[site];
      if (!replace && owner?.wiki !== wiki.key && sites.some((s) => s.slug === options.slug && s.live)) {
        return setConflict({ options, madeBy: owner?.name });
      }
      // The default home page follows the wiki, so only another choice is kept.
      updateMemory((m) => {
        m.wikis[wiki.key] = { ...options, home: options.home === home ? undefined : options.home };
      });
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
        const url = await publishWiki(deps, options, ({ step }) => {
          uploading = step === "uploading";
          setProgress({ step });
        });
        setResult(url);
        updateMemory((m) => {
          m.sites[site] = { wiki: wiki.key, name: wiki.name };
        });
      } finally {
        clearInterval(timer);
        // After a failure too: the address is taken, but nothing is live there yet.
        await listPublished(supabase!).then(setPublished, () => {});
      }
    });

  const { sites } = readMemory();
  return (
    <PublishDialog
      open={open}
      onOpenChange={setOpen}
      signedIn={signedIn}
      username={username}
      wikiName={wiki.name}
      defaultSlug={addressFor(wiki.name)}
      defaultHome={home}
      saved={saved}
      ownSlugs={published.map((s) => s.slug).filter((slug) => sites[`${username}/${slug}`]?.wiki === wiki.key)}
      conflict={conflict && { slug: conflict.options.slug, madeBy: conflict.madeBy }}
      published={published}
      selection={selection}
      progress={progress}
      result={result}
      error={error}
      onSignIn={() => {
        setOpen(false);
        window.postMessage({ type: "tiddly:open-sync" }, "*");
      }}
      onClaim={(name) => run(async () => setUsername(await claimUsername(deps, name)))}
      onPreview={(tags) => preview(tiddlers, tags)}
      onPublish={onPublish}
      onReplace={() => conflict && void onPublish(conflict.options, true)}
      onKeep={() => setConflict(null)}
      onUnpublish={(slug) =>
        run(async () => {
          await unpublishWiki(deps, slug);
          updateMemory((m) => {
            delete m.sites[`${username}/${slug}`];
          });
          setPublished(await listPublished(supabase!));
        })
      }
    />
  );
};
