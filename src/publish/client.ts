// Publishes the open wiki to pub.tiddly.app: build the site with TiddlyWiki
// (site.ts), reserve a version with the publish Edge Function, upload every
// file to its presigned R2 URL from Rust, then commit. Nothing goes live
// unless every file uploaded.

import type { PublishFile } from "../lib/api";
import { EXCALIDRAW_TYPE } from "../wiki/plugins/tiddly-excalidraw/excalidraw-core";
import { buildInteractiveSite, buildStaticSite, type Fields, IMAGE_EXTENSIONS, selectTiddlers, type Tw } from "./site";

export const PUBLIC_ORIGIN = "https://pub.tiddly.app";
const SIGN_BATCH = 1000;

export type PublishMode = "static" | "interactive";
export type PublishOptions = { slug: string; mode: PublishMode; excludeTags: string[]; home?: string };
/** Where the site is, and which tiddlers have a part that only works in the app. */
export type PublishResult = { url: string; appOnly: string[] };
export type PublishStep = { step: "building" | "uploading" | "finishing" };

export type PublishDeps = {
  /** The wiki iframe's TiddlyWiki. */
  tw: () => Tw;
  /** The app's external TiddlyWiki core, for interactive sites. */
  coreJs: (version: string) => Promise<string>;
  tiddlers: () => Promise<Fields[]>;
  /** Renders drawing scenes to SVG, leaving out any it cannot render. */
  drawings: (scenes: string[]) => Promise<Record<string, string>>;
  username: () => Promise<string | null>;
  publishedSlugs: () => Promise<string[]>;
  /** claim_username(), straight to the database. */
  claim: (name: string) => Promise<string>;
  /** The publish Edge Function, with the user's session. */
  call: (body: Record<string, unknown>) => Promise<Record<string, unknown>>;
  upload: (files: PublishFile[]) => Promise<void>;
};

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  ...Object.fromEntries(Object.entries(IMAGE_EXTENSIONS).map(([type, extension]) => [extension, type])),
};
const contentType = (path: string) => TYPES[path.slice(path.lastIndexOf(".") + 1)] ?? "application/octet-stream";

export const publishWiki = async (
  deps: PublishDeps,
  options: PublishOptions,
  onStep: (step: PublishStep) => void = () => {},
): Promise<PublishResult> => {
  const username = await deps.username();
  if (!username) throw new Error("Claim a username first");

  onStep({ step: "building" });
  const tw = deps.tw();
  const tiddlers = await deps.tiddlers();
  const included = new Set(selectTiddlers(tiddlers, options.excludeTags).included);
  const scenes = tiddlers
    .filter((t) => t.type === EXCALIDRAW_TYPE && included.has(t.title ?? ""))
    .map((t) => t.text ?? "");
  const site = {
    username,
    slug: options.slug,
    mode: options.mode,
    excludeTags: options.excludeTags,
    publicOrigin: PUBLIC_ORIGIN,
    home: options.home,
    drawings: scenes.length > 0 ? await deps.drawings(scenes) : {},
  };
  const { files, images, appOnly } =
    options.mode === "static"
      ? buildStaticSite(tw, tiddlers, site)
      : buildInteractiveSite(tw, tiddlers, site, await deps.coreJs(tw.version));
  const encoder = new TextEncoder();
  const uploads = [
    ...Object.entries(files).map(([path, body]) => ({ path, body, size: encoder.encode(body).length })),
    ...images.map((image) => ({ ...image, body: "" })),
  ];
  const paths = uploads.map((u) => u.path);
  const size = uploads.reduce((n, u) => n + u.size, 0);

  onStep({ step: "uploading" });
  const { wikiId, version } = (await deps.call({
    action: "begin",
    slug: options.slug,
    mode: options.mode,
    size,
    files: paths.length,
  })) as { wikiId: string; version: string };
  const urls: Record<string, string> = {};
  for (let i = 0; i < paths.length; i += SIGN_BATCH) {
    const signed = await deps.call({ action: "sign", wikiId, version, paths: paths.slice(i, i + SIGN_BATCH) });
    Object.assign(urls, signed.urls);
  }
  await deps.upload(
    uploads.map(({ path, size: _size, ...file }) => ({ ...file, url: urls[path], contentType: contentType(path) })),
  );

  onStep({ step: "finishing" });
  const done = await deps.call({ action: "commit", wikiId, version });
  return { url: String(done.url), appOnly };
};

export const unpublishWiki = async (deps: PublishDeps, slug: string) => {
  await deps.call({ action: "unpublish", slug });
};

// With published wikis, renaming must move their routes, which only the
// publish function can do; otherwise claim straight in the database.
export const claimUsername = async (deps: PublishDeps, name: string): Promise<string> => {
  const wanted = name.trim().toLowerCase();
  if ((await deps.publishedSlugs()).length === 0) return deps.claim(wanted);
  const { username } = await deps.call({ action: "rename", username: wanted });
  return String(username);
};
