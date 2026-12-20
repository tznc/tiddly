// @vitest-environment node
// Against the local Supabase stack: run with `supabase status -o env` in the
// environment (API_URL, ANON_KEY, SERVICE_ROLE_KEY); skipped otherwise.
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { claimUsername } from "./client";
import { listPublished, supabasePublishDeps } from "./deps";

const env = process.env;
const configured = Boolean(env.API_URL && env.ANON_KEY && env.SERVICE_ROLE_KEY);

describe.skipIf(!configured)("supabasePublishDeps (local Supabase)", () => {
  it("claims a username, reads it back and lists the user's published wikis", async () => {
    const admin = createClient(env.API_URL!, env.SERVICE_ROLE_KEY!);
    const email = `pub-${crypto.randomUUID().slice(0, 8)}@test.local`;
    const { data: created } = await admin.auth.admin.createUser({
      email,
      password: "pass-word-123",
      email_confirm: true,
    });
    const userId = created.user!.id;
    try {
      const user = createClient(env.API_URL!, env.ANON_KEY!, { auth: { persistSession: false } });
      await user.auth.signInWithPassword({ email, password: "pass-word-123" });
      const deps = supabasePublishDeps(user, () => null);
      const name = `n${crypto.randomUUID().slice(0, 8)}`;

      expect(await deps.username()).toBeNull();
      expect(await claimUsername(deps, name.toUpperCase())).toBe(name);
      expect(await deps.username()).toBe(name);
      await expect(deps.claim("admin")).rejects.toThrow("invalid or reserved username");

      // One insert each: a bulk insert sends null for columns a row leaves out.
      for (const row of <Record<string, unknown>[]>[
        {
          owner_id: userId,
          slug: "notes",
          mode: "static",
          current_version: "v1",
          size_bytes: 10,
          published_at: new Date().toISOString(),
        },
        { owner_id: userId, slug: "draft", mode: "interactive" },
      ]) {
        expect((await admin.from("published_wikis").insert(row)).error).toBeNull();
      }
      expect(await listPublished(user)).toMatchObject([
        { slug: "draft", mode: "interactive", live: false },
        { slug: "notes", mode: "static", live: true, sizeBytes: 10 },
      ]);
      expect(await deps.publishedSlugs()).toEqual(["draft", "notes"]);
    } finally {
      await admin.auth.admin.deleteUser(userId);
    }
  });

  it("needs the wiki iframe to build", () => {
    const user = createClient(env.API_URL!, env.ANON_KEY!);
    expect(() => supabasePublishDeps(user, () => null).tw()).toThrow("Open the wiki first");
  });
});
