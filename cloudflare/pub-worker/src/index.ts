// Serves published wikis on pub.tiddly.app from R2. See wrangler.jsonc for
// the bucket layout. No database, no secrets: the publish Edge Function keeps
// the route objects in step with Supabase.

export interface Env {
  PUB: R2Bucket;
}

type Route = { wikiId: string; version: string; mode: "static" | "interactive" };

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
};

// Every published wiki shares this origin, so neither mode may call out
// (connect-src) or post forms. Interactive TiddlyWiki needs inline and
// eval'd module code; prerendered pages run only their own files.
const CSP: Record<Route["mode"], string> = {
  static: [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "media-src 'self' https:",
    "font-src 'self' data:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  interactive: [
    "default-src 'self' data: blob:",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
};

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

const ROBOTS = "User-agent: *\nAllow: /\n";

const text = (body: string, status: number, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", ...SECURITY_HEADERS, ...extra },
  });

const notFound = () => text("Not found\n", 404, { "cache-control": "public, max-age=60" });

const redirect = (url: URL, pathname: string) =>
  new Response(null, {
    status: 301,
    headers: { location: `${url.origin}${pathname}${url.search}`, "cache-control": "public, max-age=300" },
  });

const readJson = async <T>(bucket: R2Bucket, key: string): Promise<T | null> => {
  const obj = await bucket.get(key);
  if (!obj) return null;
  try {
    return (await obj.json()) as T;
  } catch {
    return null;
  }
};

// Decoded path segments, or null if any segment could escape its prefix.
const segmentsOf = (pathname: string): string[] | null => {
  const raw = pathname.split("/").slice(1);
  const out: string[] = [];
  for (const seg of raw) {
    let s: string;
    try {
      s = decodeURIComponent(seg);
    } catch {
      return null;
    }
    if (s === "." || s === ".." || /[\\/\u0000-\u001f]/.test(s)) return null;
    out.push(s);
  }
  return out;
};

const typeOf = (key: string) => TYPES[key.slice(key.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";

const serve = (obj: R2ObjectBody | R2Object, key: string, route: Route, status: number, req: Request) => {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set("content-type", typeOf(key));
  headers.set("etag", obj.httpEtag);
  headers.set("content-security-policy", CSP[route.mode]);
  headers.set("x-frame-options", "DENY");
  // URLs are not versioned, so keep caches short; a republish shows within a minute.
  headers.set("cache-control", key.endsWith(".html") ? "public, max-age=60, must-revalidate" : "public, max-age=300");
  if (status === 200 && req.headers.get("if-none-match") === obj.httpEtag)
    return new Response(null, { status: 304, headers });
  const body = req.method === "HEAD" || !("body" in obj) ? null : obj.body;
  return new Response(body, { status, headers });
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method !== "GET" && req.method !== "HEAD") return text("Method not allowed\n", 405, { allow: "GET, HEAD" });
    const url = new URL(req.url);
    if (url.pathname === "/robots.txt") return text(ROBOTS, 200, { "cache-control": "public, max-age=3600" });
    if (url.pathname === "/") return redirect(new URL("https://tiddly.app"), "/");

    const segs = segmentsOf(url.pathname);
    if (!segs || segs.length < 2) return notFound();
    const [user, slug, ...rest] = segs;
    const [lowerUser, lowerSlug] = [user.toLowerCase(), slug.toLowerCase()];
    if (!NAME.test(lowerUser) || !NAME.test(lowerSlug)) return notFound();
    const tail = segs.length > 2 ? `/${rest.map(encodeURIComponent).join("/")}` : "";
    if (lowerUser !== user || lowerSlug !== slug) return redirect(url, `/${lowerUser}/${lowerSlug}${tail || "/"}`);

    const route = await readJson<Route>(env.PUB, `routes/${user}/${slug}.json`);
    if (!route) {
      const renamed = await readJson<{ redirectTo: string; expiresAt: string }>(env.PUB, `names/${user}.json`);
      const live = renamed && Date.parse(renamed.expiresAt) > Date.now() && NAME.test(renamed.redirectTo);
      if (live) return redirect(url, `/${renamed.redirectTo}/${slug}${tail || "/"}`);
      return notFound();
    }
    if (segs.length === 2) return redirect(url, `/${user}/${slug}/`);

    const prefix = `w/${route.wikiId}/${route.version}/`;
    const path = rest.join("/");
    const key = prefix + (path === "" || path.endsWith("/") ? `${path}index.html` : path);
    const head = req.method === "HEAD";
    const obj = head ? await env.PUB.head(key) : await env.PUB.get(key);
    if (obj) return serve(obj, key, route, 200, req);

    // /page -> /page/ when page/index.html exists.
    if (!path.endsWith("/") && path !== "" && (await env.PUB.head(`${prefix}${path}/index.html`))) {
      return redirect(url, `/${user}/${slug}/${rest.map(encodeURIComponent).join("/")}/`);
    }
    const missing = await env.PUB.get(`${prefix}404.html`);
    return missing ? serve(missing, `${prefix}404.html`, route, 404, req) : notFound();
  },
} satisfies ExportedHandler<Env>;
