import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1";
import type { PublishDb, PublishStore } from "./handler.ts";
import type { RoutesDb } from "./routes.ts";

// Calls the service-role RPCs from 20261222000000_publish_rpcs.sql.
export const supabaseDb = (db: SupabaseClient): PublishDb & RoutesDb => {
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T[]> => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data as T[];
  };
  return {
    beginPublish: async (user, slug, mode, size, files) => {
      const [r] = await rpc<Record<string, string | null>>("begin_publish", {
        p_user: user, p_slug: slug, p_mode: mode, p_size: size, p_files: files,
      });
      return {
        wikiId: r.wiki_id!, version: r.version!, previousVersion: r.previous_version,
        abandonedVersion: r.abandoned_version, username: r.username!,
      };
    },
    pendingVersion: async (user, wikiId) => {
      const { data } = await db.from("published_wikis").select("pending_version")
        .eq("id", wikiId).eq("owner_id", user).maybeSingle();
      return data?.pending_version ?? null;
    },
    commitPublish: async (user, wikiId, version, size, files) => {
      const [r] = await rpc<Record<string, string | null>>("commit_publish", {
        p_user: user, p_wiki_id: wikiId, p_version: version, p_size: size, p_files: files,
      });
      return { replacedVersion: r.replaced_version, username: r.username!, slug: r.slug!, mode: r.mode! };
    },
    publishedRoutes: async (user) => {
      const rows = await rpc<Record<string, string | boolean>>("published_routes", user ? { p_user: user } : {});
      return rows.map((r) => ({
        ownerId: r.owner_id as string, username: r.username as string, slug: r.slug as string,
        wikiId: r.wiki_id as string, version: r.version as string, mode: r.mode as string, entitled: r.entitled as boolean,
      }));
    },
    activeRedirects: async () =>
      (await rpc<Record<string, string>>("active_username_redirects", {})).map((r) => ({
        oldUsername: r.old_username, redirectTo: r.redirect_to, expiresAt: new Date(r.expires_at).toISOString(),
      })),
    currentUsername: async (user) => {
      const { data } = await db.from("usernames").select("username").eq("user_id", user).maybeSingle();
      return data?.username ?? null;
    },
    claimUsernameAs: async (user, name) =>
      (await db.rpc("claim_username_as", { p_user: user, p_username: name }).then(({ data, error }) => {
        if (error) throw Object.assign(new Error(error.message), { code: error.code });
        return data;
      })) as string,
    unpublish: async (user, slug) => {
      const [r] = await rpc<Record<string, string | null>>("unpublish", { p_user: user, p_slug: slug });
      if (!r) return null;
      return {
        wikiId: r.wiki_id!, liveVersion: r.live_version, pendingVersion: r.pending_version,
        username: r.username!, slug: r.slug!,
      };
    },
  };
};

export type S3Config = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; region?: string };

// Any S3-compatible bucket: R2 in production, Supabase Storage's S3
// endpoint in tests.
export const s3Store = (config: S3Config, uploadTtlSeconds = 900): PublishStore => {
  const aws = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: config.region ?? "auto",
  });
  const url = (key = "") => `${config.endpoint.replace(/\/$/, "")}/${config.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const ok = async (res: Response) => {
    if (!res.ok) throw new Error(`storage ${res.status}: ${await res.text()}`);
    return res;
  };
  const list = async (prefix: string) => {
    const out: { key: string; size: number }[] = [];
    let token: string | null = null;
    do {
      const q = new URLSearchParams({ "list-type": "2", prefix });
      if (token) q.set("continuation-token", token);
      const xml = await (await ok(await aws.fetch(`${url()}?${q}`))).text();
      for (const m of xml.matchAll(/<Contents>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<Size>(\d+)<\/Size>[\s\S]*?<\/Contents>/g)) {
        out.push({ key: decodeXml(m[1]), size: Number(m[2]) });
      }
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
        ? decodeXml(xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)?.[1] ?? "") || null
        : null;
    } while (token);
    return out;
  };
  return {
    signPut: async (key) => {
      const signed = await aws.sign(`${url(key)}?X-Amz-Expires=${uploadTtlSeconds}`, {
        method: "PUT",
        aws: { signQuery: true },
      });
      return signed.url;
    },
    list,
    put: async (key, body, contentType) => {
      await ok(await aws.fetch(url(key), { method: "PUT", body, headers: { "content-type": contentType } }));
    },
    deletePrefix: async (prefix) => {
      for (const { key } of await list(prefix)) {
        await ok(await aws.fetch(url(key), { method: "DELETE" }));
      }
    },
  };
};

const decodeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
