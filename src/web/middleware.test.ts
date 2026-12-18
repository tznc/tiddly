import { describe, expect, it } from "vitest";
import { onRequest } from "../../functions/_middleware";
import { CONTENT_SECURITY_POLICY, IMMUTABLE } from "./router";

// Stands in for Cloudflare Pages' static asset server.
const files: Record<string, string> = {
  "/_app/": "app shell",
  "/_app/assets/index-abc.js": "js",
  "/docs/": "docs",
};
const env = {
  ASSETS: {
    fetch: async (request: Request) => {
      const body = files[new URL(request.url).pathname];
      return body === undefined
        ? new Response("site 404", { status: 404 })
        : new Response(body);
    },
  },
};
const call = (path: string) => {
  const request = new Request(`https://tiddly.app${path}`);
  return onRequest({ request, env, next: () => env.ASSETS.fetch(request) });
};

describe("Pages middleware", () => {
  it("serves the app shell with CSP and noindex", async () => {
    const res = await call("/dashboard");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("app shell");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      CONTENT_SECURITY_POLICY,
    );
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it("redirects a trailing slash and keeps the query", async () => {
    const res = await call("/dashboard/?tab=wikis");
    expect(res.status).toBe(308);
    expect(res.headers.get("Location")).toBe("/dashboard?tab=wikis");
  });

  it("caches hashed app files", async () => {
    const res = await call("/_app/assets/index-abc.js");
    expect(await res.text()).toBe("js");
    expect(res.headers.get("Cache-Control")).toBe(IMMUTABLE);
  });

  it("serves the site without app headers", async () => {
    const res = await call("/docs/");
    expect(await res.text()).toBe("docs");
    expect(res.headers.get("X-Robots-Tag")).toBeNull();
  });

  it("serves the site 404 page", async () => {
    const res = await call("/alice");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("site 404");
  });
});
