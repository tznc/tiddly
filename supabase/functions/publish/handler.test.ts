import { assertEquals } from "jsr:@std/assert@1";
import { handlePublish, type PublishDb, type PublishStore } from "./handler.ts";
import type { RoutesDb } from "./routes.ts";

const USER = "00000000-0000-0000-0000-0000000000d1";
const WIKI = "11111111-1111-1111-1111-111111111111";

const fakeStore = () => {
  const objects = new Map<string, number>();
  const store: PublishStore = {
    signPut: (key) => Promise.resolve(`https://r2.test/${key}?sig`),
    list: (prefix) =>
      Promise.resolve([...objects].filter(([k]) => k.startsWith(prefix)).map(([key, size]) => ({ key, size }))),
    put: (key, body) => {
      objects.set(key, body.length);
      return Promise.resolve();
    },
    deletePrefix: (prefix) => {
      for (const k of [...objects.keys()]) if (k.startsWith(prefix)) objects.delete(k);
      return Promise.resolve();
    },
  };
  return { store, objects };
};

const fakeDb = (over: Partial<PublishDb & RoutesDb> = {}) => {
  const calls: unknown[][] = [];
  const db: PublishDb & RoutesDb = {
    publishedRoutes: () => Promise.resolve([]),
    currentUsername: () => Promise.resolve("pubber"),
    claimUsernameAs: (_user, name) => Promise.resolve(name),
    beginPublish: (...a) => {
      calls.push(["begin", ...a]);
      return Promise.resolve({
        wikiId: WIKI,
        version: "v2",
        previousVersion: "v1",
        abandonedVersion: "v0",
        username: "pubber",
      });
    },
    pendingVersion: () => Promise.resolve("v2"),
    commitPublish: (...a) => {
      calls.push(["commit", ...a]);
      return Promise.resolve({ replacedVersion: "v1", username: "pubber", slug: "notes", mode: "static" });
    },
    unpublish: () =>
      Promise.resolve({ wikiId: WIKI, liveVersion: "v2", pendingVersion: null, username: "pubber", slug: "notes" }),
    ...over,
  };
  return { db, calls };
};

Deno.test("begin reserves a version and clears an abandoned upload", async () => {
  const { store, objects } = fakeStore();
  objects.set(`w/${WIKI}/v0/index.html`, 5);
  const { db, calls } = fakeDb();
  const res = await handlePublish(
    USER,
    { action: "begin", slug: "notes", mode: "static", size: 10, files: 1 },
    db,
    store,
  );
  assertEquals(res, { status: 200, body: { wikiId: WIKI, version: "v2" } });
  assertEquals(calls[0], ["begin", USER, "notes", "static", 10, 1]);
  assertEquals(objects.size, 0);
});

Deno.test("sign returns upload urls under the version prefix", async () => {
  const { store } = fakeStore();
  const res = await handlePublish(
    USER,
    { action: "sign", wikiId: WIKI, version: "v2", paths: ["index.html", "a/b.css"] },
    fakeDb().db,
    store,
  );
  assertEquals(res, {
    status: 200,
    body: {
      urls: {
        "index.html": `https://r2.test/w/${WIKI}/v2/index.html?sig`,
        "a/b.css": `https://r2.test/w/${WIKI}/v2/a/b.css?sig`,
      },
    },
  });
});

Deno.test("sign refuses unsafe paths and foreign versions", async () => {
  const { store } = fakeStore();
  for (const path of ["../x", "/abs", "a//b", "a\\b", ""]) {
    const res = await handlePublish(
      USER,
      { action: "sign", wikiId: WIKI, version: "v2", paths: [path] },
      fakeDb().db,
      store,
    );
    assertEquals(res.status, 400, path);
  }
  const db = fakeDb({ pendingVersion: () => Promise.resolve(null) }).db;
  const res = await handlePublish(
    USER,
    { action: "sign", wikiId: WIKI, version: "v2", paths: ["index.html"] },
    db,
    store,
  );
  assertEquals(res.status, 404);
});

Deno.test("sign caps a batch at 1000 paths", async () => {
  const paths = Array.from({ length: 1001 }, (_, i) => `p${i}.html`);
  const res = await handlePublish(
    USER,
    { action: "sign", wikiId: WIKI, version: "v2", paths },
    fakeDb().db,
    fakeStore().store,
  );
  assertEquals(res.status, 400);
});

Deno.test("commit measures R2, flips the route and deletes the replaced version", async () => {
  const { store, objects } = fakeStore();
  objects.set(`w/${WIKI}/v1/index.html`, 3);
  objects.set(`w/${WIKI}/v2/index.html`, 7);
  objects.set(`w/${WIKI}/v2/a.css`, 4);
  const { db, calls } = fakeDb();
  const res = await handlePublish(USER, { action: "commit", wikiId: WIKI, version: "v2" }, db, store);
  assertEquals(res, { status: 200, body: { url: "https://pub.tiddly.app/pubber/notes/" } });
  assertEquals(calls[0], ["commit", USER, WIKI, "v2", 11, 2]);
  assertEquals(objects.has("routes/pubber/notes.json"), true);
  assertEquals(
    [...objects.keys()].some((k) => k.includes("/v1/")),
    false,
  );
});

Deno.test("commit with nothing uploaded is refused", async () => {
  const res = await handlePublish(
    USER,
    { action: "commit", wikiId: WIKI, version: "v2" },
    fakeDb().db,
    fakeStore().store,
  );
  assertEquals(res.status, 400);
});

Deno.test("unpublish removes the route and every version", async () => {
  const { store, objects } = fakeStore();
  objects.set("routes/pubber/notes.json", 1);
  objects.set(`w/${WIKI}/v2/index.html`, 7);
  const res = await handlePublish(USER, { action: "unpublish", slug: "notes" }, fakeDb().db, store);
  assertEquals(res.status, 200);
  assertEquals(objects.size, 0);
});

Deno.test("database errors map to their HTTP status", async () => {
  const db = fakeDb({
    beginPublish: () => Promise.reject(Object.assign(new Error("over limit"), { code: "PT413" })),
  }).db;
  const res = await handlePublish(
    USER,
    { action: "begin", slug: "notes", mode: "static", size: 1, files: 1 },
    db,
    fakeStore().store,
  );
  assertEquals(res, { status: 413, body: { error: "over limit" } });
});

Deno.test("rename claims the name and maps a taken name to 409", async () => {
  const { store } = fakeStore();
  assertEquals(await handlePublish(USER, { action: "rename", username: "pubby" }, fakeDb().db, store), {
    status: 200,
    body: { username: "pubby" },
  });
  const taken = fakeDb({
    claimUsernameAs: () => Promise.reject(Object.assign(new Error("username is taken"), { code: "23505" })),
  }).db;
  assertEquals((await handlePublish(USER, { action: "rename", username: "x-y" }, taken, store)).status, 409);
});

Deno.test("an action that leaves routes out of step logs a warning", async () => {
  const { store, objects } = fakeStore();
  objects.set(`w/${WIKI}/v2/index.html`, 1);
  objects.set("routes/pubber/stray.json", 1);
  const warnings: unknown[] = [];
  const res = await handlePublish(USER, { action: "commit", wikiId: WIKI, version: "v2" }, fakeDb().db, store, (w) =>
    warnings.push(w),
  );
  assertEquals(res.status, 200);
  assertEquals(warnings, [
    {
      event: "publish_routes_out_of_sync",
      user: USER,
      username: "pubber",
      missing: [],
      unexpected: ["routes/pubber/notes.json", "routes/pubber/stray.json"],
    },
  ]);
});
