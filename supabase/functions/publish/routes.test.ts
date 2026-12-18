import { assertEquals } from "jsr:@std/assert@1";
import { reconcileAll, renameUser, type RouteRow, type RoutesDb, syncUserRoutes } from "./routes.ts";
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
  ownerId: "u1", username: "alice", slug: "notes", wikiId: "w1", version: "v1", mode: "static", entitled: true, ...o,
});

const fakeDb = (rows: RouteRow[], over: Partial<RoutesDb> = {}): RoutesDb => ({
  publishedRoutes: (user) => Promise.resolve(rows.filter((r) => !user || r.ownerId === user)),
  activeRedirects: () => Promise.resolve([]),
  currentUsername: () => Promise.resolve("alice"),
  claimUsernameAs: (_user, name) => Promise.resolve(name),
  ...over,
});

const route = (r: RouteRow) => JSON.stringify({ wikiId: r.wikiId, version: r.version, mode: r.mode });

Deno.test("syncing a user writes routes for entitled wikis and drops the rest", async () => {
  const { store, objects } = fakeStore({ "routes/alice/gone.json": "{}", "routes/alicia/keep.json": "{}" });
  const notes = row({});
  await syncUserRoutes(fakeDb([notes, row({ slug: "unpaid", entitled: false })]), store, "u1");
  assertEquals(Object.fromEntries(objects), { "routes/alice/notes.json": route(notes), "routes/alicia/keep.json": "{}" });
});

Deno.test("a lapsed owner's routes are removed and come back on renewal", async () => {
  const { store, objects } = fakeStore();
  await syncUserRoutes(fakeDb([row({ entitled: false })]), store, "u1");
  assertEquals(objects.size, 0);
  await syncUserRoutes(fakeDb([row({ entitled: true })]), store, "u1");
  assertEquals([...objects.keys()], ["routes/alice/notes.json"]);
});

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

Deno.test("reconciling everything matches R2 to the database", async () => {
  const { store, objects } = fakeStore({
    "routes/bob/stale.json": "{}",
    "routes/alice/notes.json": "old",
    "names/old-name.json": "{}",
    "w/w1/v1/index.html": "<p>",
  });
  const notes = row({});
  const db = fakeDb([notes, row({ ownerId: "u2", username: "carol", slug: "lapsed", entitled: false })], {
    activeRedirects: () => Promise.resolve([{ oldUsername: "al", redirectTo: "alice", expiresAt: "2027-01-01T00:00:00.000Z" }]),
  });
  await reconcileAll(db, store);
  assertEquals(Object.fromEntries(objects), {
    "routes/alice/notes.json": route(notes),
    "names/al.json": JSON.stringify({ redirectTo: "alice", expiresAt: "2027-01-01T00:00:00.000Z" }),
    "w/w1/v1/index.html": "<p>",
  });
});
