// pub.tiddly.app on this computer, started by vitest.publish.config.ts:
//   - the real pub-worker with its own wrangler.jsonc, on an R2 bucket that lasts as long as the run
//   - the real publish Edge Function code, which signs uploads to the S3 endpoint below
// Sign-in and the database are stand-ins; supabase/tests covers the SQL.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import type { TestProject } from "vitest/node";

import { createTestHarness } from "../../cloudflare/pub-worker/node_modules/wrangler";
import { s3Store } from "../../supabase/functions/publish/adapters";
import type { PublishDb } from "../../supabase/functions/publish/handler";
import { handleRequest, R2_BUCKET } from "../../supabase/functions/publish/index";
import type { RoutesDb } from "../../supabase/functions/publish/routes";

declare module "vitest" {
  export interface ProvidedContext {
    /** `backend` answers for Supabase and storage, `pub` for pub.tiddly.app. */
    replica: { backend: string; pub: string; key: string };
  }
}

type Bucket = {
  list(options: { prefix: string; cursor?: string }): Promise<{
    objects: { key: string; size: number }[];
    truncated: boolean;
    cursor?: string;
  }>;
  put(key: string, body: Buffer): Promise<unknown>;
  delete(key: string): Promise<void>;
};
type Row = { wikiId: string; slug: string; mode: string; live: string | null; pending: string | null; next: string };

const KEY = "local-key";
const USERNAME = "alice";
const HOST = "127.0.0.1";
const S3_PATH = `/s3/${R2_BUCKET}/`;

const xml = (s = "") => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The S3 calls that the function and the uploader make. */
const s3 = async (method: string, url: URL, body: Buffer, bucket: Bucket): Promise<Response> => {
  const key = decodeURIComponent(url.pathname.slice(S3_PATH.length));
  if (method === "GET" && !key) {
    const { searchParams: query } = url;
    const page = await bucket.list({
      prefix: query.get("prefix") ?? "",
      cursor: query.get("continuation-token") ?? undefined,
    });
    const files = page.objects.map((o) => `<Contents><Key>${xml(o.key)}</Key><Size>${o.size}</Size></Contents>`);
    const next = page.truncated ? `<NextContinuationToken>${xml(page.cursor)}</NextContinuationToken>` : "";
    return new Response(
      `<ListBucketResult><IsTruncated>${page.truncated}</IsTruncated>${next}${files.join("")}</ListBucketResult>`,
    );
  }
  if (method === "PUT") await bucket.put(key, body);
  else if (method === "DELETE") await bucket.delete(key);
  else return new Response(null, { status: 501 });
  return new Response(null);
};

/** begin_publish, commit_publish and the rest, for one paying user. */
const memoryDb = (rows: Map<string, Row>): PublishDb & RoutesDb => ({
  beginPublish: async (_user, slug, mode) => {
    const row = rows.get(slug) ?? { wikiId: randomUUID(), slug, mode, live: null, pending: null, next: mode };
    const version = randomUUID();
    rows.set(slug, { ...row, pending: version, next: mode });
    const { wikiId, live: previousVersion, pending: abandonedVersion } = row;
    return { wikiId, version, previousVersion, abandonedVersion, username: USERNAME };
  },
  pendingVersion: async (_user, wikiId) => [...rows.values()].find((r) => r.wikiId === wikiId)?.pending ?? null,
  commitPublish: async (_user, wikiId, version) => {
    const row = [...rows.values()].find((r) => r.wikiId === wikiId && r.pending === version);
    if (!row) throw Object.assign(new Error("no matching publish in progress"), { code: "P0002" });
    rows.set(row.slug, { ...row, mode: row.next, live: version, pending: null });
    return { replacedVersion: row.live, username: USERNAME, slug: row.slug, mode: row.next };
  },
  unpublish: async (_user, slug) => {
    const row = rows.get(slug);
    if (!row) return null;
    rows.delete(slug);
    return { wikiId: row.wikiId, liveVersion: row.live, pendingVersion: row.pending, username: USERNAME, slug };
  },
  publishedRoutes: async () =>
    [...rows.values()].flatMap(({ slug, wikiId, mode, live }) =>
      live ? [{ ownerId: "local", username: USERNAME, slug, wikiId, version: live, mode, entitled: true }] : [],
    ),
  currentUsername: async () => USERNAME,
  claimUsernameAs: async (_user, name) => name,
});

const bodyOf = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

export default async (project: TestProject) => {
  const worker = createTestHarness({ root: "cloudflare/pub-worker", workers: [{ configPath: "wrangler.jsonc" }] });
  const { url: pub } = await worker.listen();
  const { PUB } = await worker.getWorker<{ PUB: Bucket }>().getEnv();
  const rows = new Map<string, Row>();

  const server = createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    const answer = async (body: Buffer): Promise<Response> => {
      if (url.pathname.startsWith(S3_PATH)) return s3(method, url, body, PUB);
      if (url.pathname === "/functions/v1/publish") {
        const headers = new Headers(req.headers as Record<string, string>);
        return handleRequest(new Request(url, { method, headers, body }), { getUser, db: memoryDb(rows), store });
      }
      if (url.pathname === "/rest/v1/usernames") return Response.json([{ username: USERNAME }]);
      if (url.pathname === "/rest/v1/published_wikis") {
        return Response.json([...rows.values()].map((r) => ({ slug: r.slug, mode: r.mode, current_version: r.live })));
      }
      if (url.pathname.startsWith("/wiki/")) return new Response(await readFile(join("public", url.pathname)));
      return new Response(null, { status: 404 });
    };
    const response = await answer(await bodyOf(req)).catch((e) => Response.json({ error: String(e) }, { status: 500 }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
  const backend = `http://${HOST}:${(server.address() as AddressInfo).port}`;

  const getUser = async (authorization: string) => (authorization === `Bearer ${KEY}` ? "local" : null);
  const store = s3Store({
    endpoint: `${backend}/s3`,
    bucket: R2_BUCKET,
    accessKeyId: "local",
    secretAccessKey: "local",
  });

  project.provide("replica", { backend, pub: pub.origin, key: KEY });
  return async () => {
    server.close();
    await worker.close();
  };
};
