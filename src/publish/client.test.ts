// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { claimUsername, type PublishDeps, publishWiki, unpublishWiki } from "./client";
import type { PublishFile } from "../lib/api";
import type { Tw } from "./site";

const require = createRequire(import.meta.url);
let tw: Tw;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const $tw = require("tiddlywiki").TiddlyWiki();
      $tw.boot.argv = ["--version"];
      $tw.boot.boot(() => {
        tw = $tw;
        resolve();
      });
    }),
);

const TIDDLERS = [
  { title: "Home", text: "Hello [[Other]]" },
  { title: "Other", text: "Two" },
  { title: "Secret", text: "x", tags: "private" },
];

const fakeDeps = (over: Partial<PublishDeps> = {}) => {
  const calls: Record<string, unknown>[] = [];
  const uploaded: PublishFile[] = [];
  const deps: PublishDeps = {
    tw: () => tw,
    coreJs: () => Promise.resolve("/* core */"),
    tiddlers: () => Promise.resolve(TIDDLERS),
    username: () => Promise.resolve("alice"),
    publishedSlugs: () => Promise.resolve([]),
    claim: (name) => Promise.resolve(name),
    drawings: () => Promise.resolve({}),
    call: (body) => {
      calls.push(body);
      switch (body.action) {
        case "begin":
          return Promise.resolve({ wikiId: "w1", version: "v1" });
        case "sign":
          return Promise.resolve({
            urls: Object.fromEntries((body.paths as string[]).map((p) => [p, `https://r2.test/${p}`])),
          });
        case "commit":
          return Promise.resolve({ url: "https://pub.tiddly.app/alice/notes/" });
        default:
          return Promise.resolve({ username: body.username });
      }
    },
    upload: (files) => {
      uploaded.push(...files);
      return Promise.resolve();
    },
    ...over,
  };
  return { deps, calls, uploaded };
};

const OPTIONS = { slug: "notes", mode: "static" as const, excludeTags: ["private"] };

describe("publishWiki", () => {
  it("builds, reserves, uploads every file and commits", async () => {
    const { deps, calls, uploaded } = fakeDeps();
    const steps: string[] = [];
    const { url } = await publishWiki(deps, OPTIONS, (s) => steps.push(s.step));

    expect(url).toBe("https://pub.tiddly.app/alice/notes/");
    expect(steps).toEqual(["building", "uploading", "finishing"]);
    const begin = calls[0];
    expect(begin).toMatchObject({ action: "begin", slug: "notes", mode: "static", files: 6 });
    expect(begin.size).toBe(uploaded.reduce((n, f) => n + new TextEncoder().encode(f.body).length, 0));
    expect(calls.at(-1)).toEqual({ action: "commit", wikiId: "w1", version: "v1" });
    expect(uploaded.map((f) => f.url).sort()).toContain("https://r2.test/other/index.html");
    expect(uploaded.find((f) => f.url.endsWith("style.css"))?.contentType).toBe("text/css; charset=utf-8");
    expect(uploaded.some((f) => f.body.includes("Secret"))).toBe(false);
  });

  it("signs uploads in batches of at most 1000", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({ title: `Page ${i}`, text: "x" }));
    const { deps, calls } = fakeDeps({ tiddlers: () => Promise.resolve(many) });
    await publishWiki(deps, OPTIONS);
    const batches = calls.filter((c) => c.action === "sign").map((c) => (c.paths as string[]).length);
    expect(batches).toEqual([1000, 504]);
  });

  it("ships the app's TiddlyWiki core in interactive mode", async () => {
    const { deps, uploaded } = fakeDeps();
    await publishWiki(deps, { ...OPTIONS, mode: "interactive" });
    expect(uploaded.map((f) => f.url).sort()).toEqual([
      "https://r2.test/index.html",
      `https://r2.test/tiddlywikicore-${tw.version}.js`,
    ]);
    expect(uploaded.find((f) => f.url.endsWith(".js"))?.body).toBe("/* core */");
  });

  it("names the tiddlers with parts that only work in the app", async () => {
    const agenda = { title: "Agenda", text: "<$tiddly-org-agenda/>" };
    const { deps } = fakeDeps({ tiddlers: () => Promise.resolve([...TIDDLERS, agenda]) });
    expect(await publishWiki(deps, OPTIONS)).toEqual({
      url: "https://pub.tiddly.app/alice/notes/",
      appOnly: ["Agenda"],
    });
  });

  it("renders the drawings it publishes, and no others", async () => {
    const type = "application/vnd.excalidraw+json";
    const drawings = vi.fn(async (scenes: string[]) => Object.fromEntries(scenes.map((s) => [s, `<svg>${s}</svg>`])));
    const { deps, uploaded } = fakeDeps({
      drawings,
      tiddlers: () =>
        Promise.resolve([
          { title: "Plan", type, text: "plan" },
          { title: "Diary sketch", type, text: "secret", tags: "private" },
        ]),
    });
    expect((await publishWiki(deps, OPTIONS)).appOnly).toEqual([]);
    expect(drawings).toHaveBeenCalledWith(["plan"]);
    expect(uploaded.find((f) => f.url.endsWith("/plan/index.html"))?.body).toContain(
      encodeURIComponent("<svg>plan</svg>"),
    );
  });

  it("uploads an image by its tiddler title and counts its size", async () => {
    const photo = { title: "Photo", type: "image/png", _size: "5000" };
    const page = { title: "Trip", text: "[img[Photo]]" };
    const { deps, calls, uploaded } = fakeDeps({ tiddlers: () => Promise.resolve([page, photo]) });
    await publishWiki(deps, OPTIONS);
    expect(uploaded).toContainEqual({
      url: "https://r2.test/images/photo.png",
      body: "",
      contentType: "image/png",
      tiddler: "Photo",
    });
    const text = uploaded.reduce((n, f) => n + new TextEncoder().encode(f.body).length, 0);
    expect(calls[0]).toMatchObject({ action: "begin", files: uploaded.length, size: text + 5000 });
  });

  it("needs a username first", async () => {
    const { deps } = fakeDeps({ username: () => Promise.resolve(null) });
    await expect(publishWiki(deps, OPTIONS)).rejects.toThrow("Claim a username first");
  });

  it("does not commit when an upload fails", async () => {
    const { deps, calls } = fakeDeps({ upload: () => Promise.reject(new Error("upload failed: HTTP 403")) });
    await expect(publishWiki(deps, OPTIONS)).rejects.toThrow("HTTP 403");
    expect(calls.some((c) => c.action === "commit")).toBe(false);
  });
});

describe("claimUsername", () => {
  it("claims directly when nothing is published yet", async () => {
    const { deps, calls } = fakeDeps();
    expect(await claimUsername(deps, "Alicia")).toBe("alicia");
    expect(calls).toEqual([]);
  });

  it("renames through the publish function so published wikis follow", async () => {
    const { deps, calls } = fakeDeps({ publishedSlugs: () => Promise.resolve(["notes"]) });
    expect(await claimUsername(deps, "alicia")).toBe("alicia");
    expect(calls).toEqual([{ action: "rename", username: "alicia" }]);
  });
});

describe("unpublishWiki", () => {
  it("asks the publish function to take the wiki down", async () => {
    const { deps, calls } = fakeDeps();
    await unpublishWiki(deps, "notes");
    expect(calls).toEqual([{ action: "unpublish", slug: "notes" }]);
  });
});
