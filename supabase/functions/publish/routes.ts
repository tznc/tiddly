// Keeps R2's routing objects in step with the database. The serving Worker
// reads only these:
//   routes/<username>/<slug>.json -> { wikiId, version, mode }   one per live wiki of a paying owner
//   names/<old-username>.json     -> { redirectTo, expiresAt }   one per rename, for 90 days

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
  activeRedirects: () => Promise<{ oldUsername: string; redirectTo: string; expiresAt: string }[]>;
  currentUsername: (user: string) => Promise<string | null>;
  claimUsernameAs: (user: string, name: string) => Promise<string>;
};

const REDIRECT_DAYS = 90;

const routeBody = (r: RouteRow) => JSON.stringify({ wikiId: r.wikiId, version: r.version, mode: r.mode });
const nameKey = (username: string) => `names/${username}.json`;

// Makes `prefix` hold exactly `wanted`, leaving other keys alone.
const mirror = async (store: PublishStore, prefix: string, wanted: Map<string, string>) => {
  for (const { key } of await store.list(prefix)) {
    if (!wanted.has(key)) await store.deletePrefix(key);
  }
  for (const [key, body] of wanted) await store.put(key, body, "application/json");
};

const routesOf = (rows: RouteRow[]) =>
  new Map(rows.filter((r) => r.entitled).map((r) => [routeKey(r.username, r.slug), routeBody(r)]));

export const syncUserRoutes = async (db: RoutesDb, store: PublishStore, user: string) => {
  const username = await db.currentUsername(user);
  if (!username) return;
  await mirror(store, `routes/${username}/`, routesOf(await db.publishedRoutes(user)));
};

export const renameUser = async (db: RoutesDb, store: PublishStore, user: string, name: string, now = Date.now()) => {
  const old = await db.currentUsername(user);
  const renamed = await db.claimUsernameAs(user, name);
  if (old && old !== renamed) {
    await store.deletePrefix(`routes/${old}/`);
    const expiresAt = new Date(now + REDIRECT_DAYS * 864e5).toISOString();
    await store.put(nameKey(old), JSON.stringify({ redirectTo: renamed, expiresAt }), "application/json");
  }
  // Taking back a name ends its redirect.
  await store.deletePrefix(nameKey(renamed));
  await syncUserRoutes(db, store, user);
  return renamed;
};

export const reconcileAll = async (db: RoutesDb, store: PublishStore) => {
  await mirror(store, "routes/", routesOf(await db.publishedRoutes()));
  const redirects = await db.activeRedirects();
  await mirror(
    store,
    "names/",
    new Map(redirects.map((r) => [nameKey(r.oldUsername), JSON.stringify({ redirectTo: r.redirectTo, expiresAt: r.expiresAt })])),
  );
};
