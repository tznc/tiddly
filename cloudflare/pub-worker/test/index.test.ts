import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";

const BASE = "https://pub.tiddly.app";
const WIKI = "11111111-1111-1111-1111-111111111111";

const get = (path: string, init?: RequestInit) => worker.fetch(new Request(BASE + path, init), env);

const publish = async (
  username: string,
  slug: string,
  mode: "static" | "interactive",
  files: Record<string, string>,
) => {
  await env.PUB.put(`routes/${username}/${slug}.json`, JSON.stringify({ wikiId: WIKI, version: "v1", mode }));
  for (const [path, body] of Object.entries(files)) await env.PUB.put(`w/${WIKI}/v1/${path}`, body);
};

beforeEach(async () => {
  const listed = await env.PUB.list();
  if (listed.objects.length) await env.PUB.delete(listed.objects.map((o) => o.key));
});

describe("routing", () => {
  it("serves a wiki's index page with HTML headers", async () => {
    await publish("alice", "notes", "static", { "index.html": "<h1>Home</h1>" });
    const res = await get("/alice/notes/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toBe("<h1>Home</h1>");
  });

  it("adds the trailing slash to a wiki root", async () => {
    await publish("alice", "notes", "static", { "index.html": "x" });
    const res = await get("/alice/notes?x=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe(`${BASE}/alice/notes/?x=1`);
  });

  it("serves pretty URLs from <page>/index.html", async () => {
    await publish("alice", "notes", "static", { "getting-started/index.html": "<p>GS</p>" });
    expect(await (await get("/alice/notes/getting-started/")).text()).toBe("<p>GS</p>");
    const res = await get("/alice/notes/getting-started");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe(`${BASE}/alice/notes/getting-started/`);
  });

  it("sets content types from the extension", async () => {
    await publish("alice", "notes", "static", {
      "a.css": "",
      "b.js": "",
      "sitemap.xml": "",
      "c.svg": "",
      "d.woff2": "",
    });
    expect((await get("/alice/notes/a.css")).headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect((await get("/alice/notes/b.js")).headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect((await get("/alice/notes/sitemap.xml")).headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect((await get("/alice/notes/c.svg")).headers.get("content-type")).toBe("image/svg+xml");
    expect((await get("/alice/notes/d.woff2")).headers.get("content-type")).toBe("font/woff2");
  });

  it("matches usernames and slugs case-insensitively", async () => {
    await publish("alice", "notes", "static", { "index.html": "x" });
    const res = await get("/Alice/Notes/");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe(`${BASE}/alice/notes/`);
  });

  it("redirects a renamed username, keeping the rest of the path", async () => {
    const expiresAt = new Date(Date.now() + 864e5).toISOString();
    await env.PUB.put("names/alice.json", JSON.stringify({ redirectTo: "alicia", expiresAt }));
    const res = await get("/alice/notes/page/?q=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe(`${BASE}/alicia/notes/page/?q=1`);
  });

  it("ignores an expired rename redirect", async () => {
    const expiresAt = new Date(Date.now() - 1000).toISOString();
    await env.PUB.put("names/alice.json", JSON.stringify({ redirectTo: "alicia", expiresAt }));
    expect((await get("/alice/notes/")).status).toBe(404);
  });

  it("refuses path traversal", async () => {
    await publish("alice", "notes", "static", { "index.html": "x" });
    expect((await get("/alice/notes/%2e%2e/%2e%2e/routes/alice/notes.json")).status).toBe(404);
  });

  it("only allows GET and HEAD", async () => {
    await publish("alice", "notes", "static", { "index.html": "x" });
    expect((await get("/alice/notes/", { method: "POST" })).status).toBe(405);
    const head = await get("/alice/notes/", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
});

describe("not found", () => {
  it("uses the wiki's own 404 page when it has one", async () => {
    await publish("alice", "notes", "static", { "index.html": "x", "404.html": "<p>lost</p>" });
    const res = await get("/alice/notes/missing/");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("<p>lost</p>");
  });

  it("is a plain 404 for unknown wikis, bare usernames and internal keys", async () => {
    for (const path of ["/bob/notes/", "/alice/", "/routes/alice/notes.json", "/w/x/v1/index.html"]) {
      expect((await get(path)).status, path).toBe(404);
    }
  });
});

describe("headers", () => {
  it("locks static wikis down to their own scripts", async () => {
    await publish("alice", "notes", "static", { "index.html": "x" });
    const res = await get("/alice/notes/");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("lets interactive wikis run TiddlyWiki but not call out", async () => {
    await publish("alice", "tw", "interactive", { "index.html": "x" });
    const csp = (await get("/alice/tw/")).headers.get("content-security-policy") ?? "";
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
  });

  it("answers a matching If-None-Match with 304", async () => {
    await publish("alice", "notes", "static", { "index.html": "x" });
    const etag = (await get("/alice/notes/")).headers.get("etag")!;
    expect(etag).toBeTruthy();
    expect((await get("/alice/notes/", { headers: { "if-none-match": etag } })).status).toBe(304);
  });

  it("serves a site-wide robots.txt", async () => {
    const res = await get("/robots.txt");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("User-agent: *");
  });
});
