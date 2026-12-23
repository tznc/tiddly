// The app's PublishDeps: supabase-js for the username and the publish Edge
// Function, Rust for tiddlers and uploads, and the wiki iframe's TiddlyWiki.

import type { SupabaseClient } from "@supabase/supabase-js";

import { publishTiddlers, publishUpload } from "../lib/api";
import { collectDrawingSvgs, loadSceneRenderer } from "../wiki/plugins/tiddly-excalidraw/export-svgs";
import type { PublishDeps, PublishMode } from "./client";
import type { Tw } from "./site";

export type PublishedWiki = {
  slug: string;
  mode: PublishMode;
  publishedAt: string | null;
  sizeBytes: number;
  live: boolean;
};

const fail = (message: string): never => {
  throw new Error(message);
};

// supabase-js wraps non-2xx function responses; surface the function's own message.
const functionError = async (error: { message: string; context?: unknown }) => {
  const res = error.context as Response | undefined;
  const body = res && typeof res.json === "function" ? await res.json().catch(() => null) : null;
  return new Error(body?.error ?? error.message);
};

export const supabasePublishDeps = (supabase: SupabaseClient, iframe: () => HTMLIFrameElement | null) => {
  type AppTw = Tw & { modules: { execute: (title: string) => unknown } };
  const tw = () => (iframe()?.contentWindow as { $tw?: AppTw } | null)?.$tw ?? fail("Open the wiki first");
  const deps: PublishDeps = {
    tw,
    coreJs: async (version) => {
      const res = await fetch(`/wiki/tiddlywikicore-${version}.js`);
      return res.ok ? res.text() : fail(`Could not load the TiddlyWiki core (${res.status})`);
    },
    tiddlers: publishTiddlers,
    drawings: (scenes) =>
      collectDrawingSvgs({ export_drawing_scenes: () => Promise.resolve(scenes) }, [], () =>
        loadSceneRenderer((title) => tw().modules.execute(title)),
      ),
    username: async () => {
      const { data, error } = await supabase.from("usernames").select("username").maybeSingle();
      if (error) throw new Error(error.message);
      return data?.username ?? null;
    },
    publishedSlugs: async () => (await listPublished(supabase)).map((w) => w.slug),
    claim: async (name) => {
      const { data, error } = await supabase.rpc("claim_username", { p_username: name });
      if (error) throw new Error(error.message);
      return data as string;
    },
    call: async (body) => {
      const { data, error } = await supabase.functions.invoke("publish", { body });
      if (error) throw await functionError(error);
      return data;
    },
    upload: (files) => publishUpload(files),
  };
  return deps;
};

export const listPublished = async (supabase: SupabaseClient): Promise<PublishedWiki[]> => {
  const { data, error } = await supabase
    .from("published_wikis")
    .select("slug, mode, published_at, size_bytes, current_version")
    .order("slug");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    slug: r.slug,
    mode: r.mode,
    publishedAt: r.published_at,
    sizeBytes: r.size_bytes,
    live: r.current_version !== null,
  }));
};
