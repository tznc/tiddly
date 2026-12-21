// Publishes a wiki to pub.tiddly.app. The app uploads the built site straight
// to R2 with presigned URLs; this function never handles file bodies.
//
//   begin     -> reserve a version (the DB checks entitlement and limits)
//   sign      -> presigned PUT URLs under w/<wiki_id>/<version>/
//   commit    -> measure what landed in R2, go live, rewrite the route object,
//                delete the replaced version
//   unpublish -> delete the route object and every version
//   rename    -> claim a new username and move the routes (see routes.ts)
//
// The serving Worker reads only routes/<username>/<slug>.json and w/....

import { checkUserRoutes, type DriftWarning, renameUser, type RoutesDb } from "./routes.ts";

export const PUBLIC_ORIGIN = "https://pub.tiddly.app";
const MAX_SIGN_BATCH = 1000;

export type PublishDb = {
  beginPublish: (
    user: string,
    slug: string,
    mode: string,
    size: number,
    files: number,
  ) => Promise<{
    wikiId: string;
    version: string;
    previousVersion: string | null;
    abandonedVersion: string | null;
    username: string;
  }>;
  pendingVersion: (user: string, wikiId: string) => Promise<string | null>;
  commitPublish: (
    user: string,
    wikiId: string,
    version: string,
    size: number,
    files: number,
  ) => Promise<{
    replacedVersion: string | null;
    username: string;
    slug: string;
    mode: string;
  }>;
  unpublish: (
    user: string,
    slug: string,
  ) => Promise<{
    wikiId: string;
    liveVersion: string | null;
    pendingVersion: string | null;
    username: string;
    slug: string;
  } | null>;
};

export type PublishStore = {
  signPut: (key: string) => Promise<string>;
  list: (prefix: string) => Promise<{ key: string; size: number }[]>;
  put: (key: string, body: string, contentType: string) => Promise<void>;
  deletePrefix: (prefix: string) => Promise<void>;
};

export type PublishResult = { status: number; body: Record<string, unknown> };

const versionPrefix = (wikiId: string, version: string) => `w/${wikiId}/${version}/`;
export const routeKey = (username: string, slug: string) => `routes/${username}/${slug}.json`;

// Relative, normalised paths only: no "..", empty segments, backslashes or
// control characters.
const isSafePath = (path: unknown): path is string =>
  typeof path === "string" &&
  path.length > 0 &&
  path.length <= 512 &&
  !/[\\\u0000-\u001f]/.test(path) &&
  path.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");

const bad = (error: string, status = 400): PublishResult => ({ status, body: { error } });

// After an action changes routes, report any drift; never fail the request for it.
const check = (db: RoutesDb, store: PublishStore, user: string, warn?: (w: DriftWarning) => void) =>
  checkUserRoutes(db, store, user, warn).catch((error) =>
    console.warn(JSON.stringify({ event: "publish_routes_check_failed", user, error: String(error) })),
  );

const STATUS_BY_CODE: Record<string, number> = {
  PT402: 402,
  PT413: 413,
  PT429: 429,
  P0002: 404,
  "22023": 400,
  "23505": 409,
};

export const handlePublish = async (
  user: string,
  // deno-lint-ignore no-explicit-any
  req: any,
  db: PublishDb & RoutesDb,
  store: PublishStore,
  warn?: (warning: DriftWarning) => void,
): Promise<PublishResult> => {
  try {
    switch (req?.action) {
      case "begin": {
        const begun = await db.beginPublish(
          user,
          String(req.slug),
          String(req.mode),
          Number(req.size),
          Number(req.files),
        );
        if (begun.abandonedVersion) await store.deletePrefix(versionPrefix(begun.wikiId, begun.abandonedVersion));
        return { status: 200, body: { wikiId: begun.wikiId, version: begun.version } };
      }
      case "sign": {
        const paths: unknown[] = Array.isArray(req.paths) ? req.paths : [];
        if (paths.length === 0 || paths.length > MAX_SIGN_BATCH) return bad(`send 1 to ${MAX_SIGN_BATCH} paths`);
        if (!paths.every(isSafePath)) return bad("invalid path");
        if ((await db.pendingVersion(user, String(req.wikiId))) !== req.version) {
          return bad("no matching publish in progress", 404);
        }
        const prefix = versionPrefix(req.wikiId, req.version);
        const urls: Record<string, string> = {};
        for (const path of paths as string[]) urls[path] = await store.signPut(prefix + path);
        return { status: 200, body: { urls } };
      }
      case "commit": {
        const objects = await store.list(versionPrefix(String(req.wikiId), String(req.version)));
        if (objects.length === 0) return bad("nothing was uploaded");
        const size = objects.reduce((sum, o) => sum + o.size, 0);
        const done = await db.commitPublish(user, req.wikiId, req.version, size, objects.length);
        await store.put(
          routeKey(done.username, done.slug),
          JSON.stringify({ wikiId: req.wikiId, version: req.version, mode: done.mode }),
          "application/json",
        );
        if (done.replacedVersion) await store.deletePrefix(versionPrefix(req.wikiId, done.replacedVersion));
        await check(db, store, user, warn);
        return { status: 200, body: { url: `${PUBLIC_ORIGIN}/${done.username}/${done.slug}/` } };
      }
      case "unpublish": {
        const gone = await db.unpublish(user, String(req.slug));
        if (!gone) return bad("not published", 404);
        await store.deletePrefix(routeKey(gone.username, gone.slug));
        await store.deletePrefix(`w/${gone.wikiId}/`);
        await check(db, store, user, warn);
        return { status: 200, body: {} };
      }
      case "rename": {
        const username = await renameUser(db, store, user, String(req.username));
        await check(db, store, user, warn);
        return { status: 200, body: { username } };
      }
      default:
        return bad("unknown action");
    }
  } catch (error) {
    const status = STATUS_BY_CODE[(error as { code?: string }).code ?? ""];
    if (!status) throw error;
    return bad((error as Error).message, status);
  }
};
