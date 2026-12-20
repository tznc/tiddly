// Full publish round trip against the local Supabase stack: real RPCs, and
// Supabase Storage's S3 endpoint standing in for R2. Run with the output of
// `supabase status -o env` in the environment; skipped otherwise.

import { assertEquals } from "jsr:@std/assert@1";
import { createClient } from "npm:@supabase/supabase-js@2";
import { s3Store, supabaseDb } from "./adapters.ts";
import { handlePublish } from "./handler.ts";
import { checkUserRoutes } from "./routes.ts";

const env = (name: string) => Deno.env.get(name) ?? "";
const configured = ["API_URL", "SERVICE_ROLE_KEY", "STORAGE_S3_URL", "S3_PROTOCOL_ACCESS_KEY_ID"].every(env);

Deno.test({
  name: "publish, republish and unpublish round trip",
  ignore: !configured,
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const admin = createClient(env("API_URL"), env("SERVICE_ROLE_KEY"));
    const bucket = `publish-test-${crypto.randomUUID().slice(0, 8)}`;
    await admin.storage.createBucket(bucket);
    const { data: created } = await admin.auth.admin.createUser({ email: `${bucket}@test.local`, email_confirm: true });
    const user = created.user!.id;
    await admin
      .from("entitlements")
      .insert({ user_id: user, status: "active", current_period_end: new Date(Date.now() + 864e5).toISOString() });
    await admin.from("usernames").insert({ user_id: user, username: bucket });

    const db = supabaseDb(admin);
    const store = s3Store({
      endpoint: env("STORAGE_S3_URL"),
      bucket,
      accessKeyId: env("S3_PROTOCOL_ACCESS_KEY_ID"),
      secretAccessKey: env("S3_PROTOCOL_ACCESS_KEY_SECRET"),
      region: env("S3_PROTOCOL_REGION") || "local",
    });
    const publish = async (html: string) => {
      const begun = await handlePublish(
        user,
        { action: "begin", slug: "notes", mode: "static", size: html.length, files: 1 },
        db,
        store,
      );
      assertEquals(begun.status, 200);
      const { wikiId, version } = begun.body as { wikiId: string; version: string };
      const signed = await handlePublish(user, { action: "sign", wikiId, version, paths: ["index.html"] }, db, store);
      const url = (signed.body.urls as Record<string, string>)["index.html"];
      assertEquals((await fetch(url, { method: "PUT", body: html })).status, 200);
      const committed = await handlePublish(user, { action: "commit", wikiId, version }, db, store);
      assertEquals(committed.status, 200);
      return { wikiId, version, url: committed.body.url };
    };

    try {
      const first = await publish("<p>one</p>");
      assertEquals(first.url, `https://pub.tiddly.app/${bucket}/notes/`);
      const second = await publish("<p>two!</p>");
      const keys = (await store.list("")).map((o) => o.key).sort();
      assertEquals(keys, [`routes/${bucket}/notes.json`, `w/${second.wikiId}/${second.version}/index.html`]);
      const row = await admin
        .from("published_wikis")
        .select("current_version,size_bytes")
        .eq("id", second.wikiId)
        .single();
      assertEquals(row.data, { current_version: second.version, size_bytes: 11 });

      assertEquals((await handlePublish(user, { action: "unpublish", slug: "notes" }, db, store)).status, 200);
      assertEquals(await store.list(""), []);
    } finally {
      await admin.auth.admin.deleteUser(user);
      await admin.storage.emptyBucket(bucket);
      await admin.storage.deleteBucket(bucket);
    }
  },
});

Deno.test({
  name: "rename moves routes, and a lapsed subscription is reported as drift",
  ignore: !configured,
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const admin = createClient(env("API_URL"), env("SERVICE_ROLE_KEY"));
    const bucket = `routes-test-${crypto.randomUUID().slice(0, 8)}`;
    await admin.storage.createBucket(bucket);
    const { data: created } = await admin.auth.admin.createUser({ email: `${bucket}@test.local`, email_confirm: true });
    const user = created.user!.id;
    const name = bucket.replace("routes-test-", "rt-");
    await admin
      .from("entitlements")
      .insert({ user_id: user, status: "active", current_period_end: new Date(Date.now() + 864e5).toISOString() });
    // Old enough that the 30-day rename limit does not apply.
    await admin.from("usernames").insert({ user_id: user, username: name, changed_at: "2026-01-01T00:00:00Z" });
    const db = supabaseDb(admin);
    const store = s3Store({
      endpoint: env("STORAGE_S3_URL"),
      bucket,
      accessKeyId: env("S3_PROTOCOL_ACCESS_KEY_ID"),
      secretAccessKey: env("S3_PROTOCOL_ACCESS_KEY_SECRET"),
      region: env("S3_PROTOCOL_REGION") || "local",
    });
    const keys = async () =>
      (await store.list(""))
        .map((o) => o.key)
        .filter((k) => !k.startsWith("w/"))
        .sort();
    try {
      const begun = await handlePublish(
        user,
        { action: "begin", slug: "notes", mode: "static", size: 1, files: 1 },
        db,
        store,
      );
      const { wikiId, version } = begun.body as { wikiId: string; version: string };
      await store.put(`w/${wikiId}/${version}/index.html`, "x", "text/html");
      await handlePublish(user, { action: "commit", wikiId, version }, db, store);

      const renamed = await handlePublish(user, { action: "rename", username: `${name}-b` }, db, store);
      assertEquals(renamed.body, { username: `${name}-b` });
      assertEquals(await keys(), [`names/${name}.json`, `routes/${name}-b/notes.json`]);

      // A lapse leaves the route in place; the check reports it and changes nothing.
      await admin.from("entitlements").update({ status: "canceled" }).eq("user_id", user);
      const warnings: unknown[] = [];
      await checkUserRoutes(db, store, user, (w) => warnings.push(w));
      assertEquals(warnings, [
        {
          event: "publish_routes_out_of_sync",
          user,
          username: `${name}-b`,
          missing: [],
          unexpected: [`routes/${name}-b/notes.json`],
        },
      ]);
      assertEquals(await keys(), [`names/${name}.json`, `routes/${name}-b/notes.json`]);
    } finally {
      await admin.auth.admin.deleteUser(user);
      await admin.storage.emptyBucket(bucket);
      await admin.storage.deleteBucket(bucket);
    }
  },
});
