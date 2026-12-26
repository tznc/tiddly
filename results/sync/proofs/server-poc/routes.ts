// Routing objects in R2 that the serving Worker reads:
//   routes/<username>/<slug>.json -> { wikiId, version, mode }   one per live wiki of a paying owner
//   names/<old-username>.json     -> { redirectTo, expiresAt }   one per rename, for 90 days
//
// They are written only by the actions that change them (commit, unpublish,
// rename). Nothing repairs drift; checkUserRoutes logs it instead.

import { type PublishStore, routeKey } from "./handler.ts";

export type RouteRow = {
  ownerId: string;
  username: string;
  slug: string;
  wikiId: string;
  version: string;
  mode: string;
  entitled: boolean;
};

export type RoutesDb = {
  publishedRoutes: (user?: string) => Promise<RouteRow[]>;
  currentUsername: (user: string) => Promise<string | null>;
  claimUsernameAs: (user: string, name: string) => Promise<string>;
};

export type DriftWarning = {
  event: "publish_routes_out_of_sync";
  user: string;
  username: string;
  missing: string[];
  unexpected: string[];
};

const REDIRECT_DAYS = 90;

const routeBody = (r: RouteRow) => JSON.stringify({ wikiId: r.wikiId, version: r.version, mode: r.mode });
const nameKey = (username: string) => `names/${username}.json`;
const wantedKeys = (rows: RouteRow[]) => rows.filter((r) => r.entitled).map((r) => routeKey(r.username, r.slug));

export const renameUser = async (db: RoutesDb, store: PublishStore, user: string, name: string, now = Date.now()) => {
  const old = await db.currentUsername(user);
  const renamed = await db.claimUsernameAs(user, name);
  if (old && old !== renamed) {
    await store.deletePrefix(`routes/${old}/`);
    const expiresAt = new Date(now + REDIRECT_DAYS * 864e5).toISOString();
    await store.put(nameKey(old), JSON.stringify({ redirectTo: renamed, expiresAt }), "application/json");
    for (const r of (await db.publishedRoutes(user)).filter((r) => r.entitled)) {
      await store.put(routeKey(renamed, r.slug), routeBody(r), "application/json");
    }
  }
  // Taking back a name ends its redirect.
  await store.deletePrefix(nameKey(renamed));
  return renamed;
};

// Compares the user's routes in R2 with the database and reports any
// difference to `warn` (the function logs). Changes nothing.
export const checkUserRoutes = async (
  db: RoutesDb,
  store: PublishStore,
  user: string,
  warn: (warning: DriftWarning) => void = (w) => console.warn(JSON.stringify(w)),
) => {
  const username = await db.currentUsername(user);
  if (!username) return;
  const wanted = new Set(wantedKeys(await db.publishedRoutes(user)));
  const present = new Set((await store.list(`routes/${username}/`)).map((o) => o.key));
  const missing = [...wanted].filter((k) => !present.has(k)).sort();
  const unexpected = [...present].filter((k) => !wanted.has(k)).sort();
  if (missing.length || unexpected.length) {
    warn({ event: "publish_routes_out_of_sync", user, username, missing, unexpected });
  }
};
