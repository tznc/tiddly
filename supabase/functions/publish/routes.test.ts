import { assertEquals } from "jsr:@std/assert@1";
import { checkUserRoutes, renameUser, type RouteRow, type RoutesDb } from "./routes.ts";
import type { PublishStore } from "./handler.ts";

const fakeStore = (initial: Record<string, string> = {}) => {
  const objects = new Map(Object.entries(initial));
  const store: PublishStore = {
    signPut: () => Promise.resolve(""),
    list: (prefix) =>
      Promise.resolve([...objects].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, size: v.length }))),
    put: (key, body) => {
      objects.set(key, body);
      return Promise.resolve();
    },
    deletePrefix: (prefix) => {
      for (const k of [...objects.keys()]) if (k.startsWith(prefix)) objects.delete(k);
      return Promise.resolve();
    },
  };
  return { store, objects };
};

const row = (o: Partial<RouteRow>): RouteRow => ({
  ownerId: "u1",
  username: "alice",
  slug: "notes",
  wikiId: "w1",
  version: "v1",
  mode: "static",
  entitled: true,
  ...o,
});

const fakeDb = (rows: RouteRow[], over: Partial<RoutesDb> = {}): RoutesDb => ({
  publishedRoutes: (user) => Promise.resolve(rows.filter((r) => !user || r.ownerId === user)),
  currentUsername: () => Promise.resolve("alice"),
  claimUsernameAs: (_user, name) => Promise.resolve(name),
  ...over,
});

const route = (r: RouteRow) => JSON.stringify({ wikiId: r.wikiId, version: r.version, mode: r.mode });

Deno.test("renaming moves routes and leaves an expiring redirect at the old name", async () => {
  const { store, objects } = fakeStore({ "routes/alice/notes.json": "{}", "names/alicia.json": "{}" });
  const db = fakeDb([row({ username: "alicia" })]);
  const now = Date.parse("2026-12-18T00:00:00Z");
  assertEquals(await renameUser(db, store, "u1", "alicia", now), "alicia");
  assertEquals([...objects.keys()].sort(), ["names/alice.json", "routes/alicia/notes.json"]);
  assertEquals(JSON.parse(objects.get("names/alice.json")!), {
    redirectTo: "alicia",
    expiresAt: "2027-03-18T00:00:00.000Z",
  });
});

Deno.test("a first claim writes no redirect", async () => {
  const { store, objects } = fakeStore();
  await renameUser(fakeDb([], { currentUsername: () => Promise.resolve(null) }), store, "u1", "alice");
  assertEquals(objects.size, 0);
});

Deno.test("checking routes logs drift and changes nothing", async () => {
  const initial = { "routes/alice/gone.json": "{}", "routes/alicia/other.json": "{}" };
  const { store, objects } = fakeStore(initial);
  const warnings: unknown[] = [];
  const db = fakeDb([row({}), row({ slug: "unpaid", entitled: false })]);
  await checkUserRoutes(db, store, "u1", (w) => warnings.push(w));
  assertEquals(warnings, [
    {
      event: "publish_routes_out_of_sync",
      user: "u1",
      username: "alice",
      missing: ["routes/alice/notes.json"],
      unexpected: ["routes/alice/gone.json"],
    },
  ]);
  assertEquals(Object.fromEntries(objects), initial);
});

Deno.test("checking routes in step logs nothing", async () => {
  const { store } = fakeStore({ "routes/alice/notes.json": "{}" });
  const warnings: unknown[] = [];
  await checkUserRoutes(fakeDb([row({})]), store, "u1", (w) => warnings.push(w));
  assertEquals(warnings, []);
});
