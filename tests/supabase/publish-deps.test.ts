// @vitest-environment node
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { claimUsername } from "../../src/publish/client";
import { listPublished, supabasePublishDeps } from "../../src/publish/deps";
import { ANON_KEY, SERVICE_KEY, SUPABASE_URL } from "./stack";

describe("supabasePublishDeps against Supabase", () => {
  it("claims a username, reads it back and lists the user's published wikis", async () => {
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const email = `pub-${crypto.randomUUID().slice(0, 8)}@test.local`;
    const { data: created } = await admin.auth.admin.createUser({
      email,
      password: "pass-word-123",
      email_confirm: true,
    });
    const userId = created.user!.id;
    try {
      const user = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
      await user.auth.signInWithPassword({ email, password: "pass-word-123" });
      const deps = supabasePublishDeps(user, () => null);
      const name = `n${crypto.randomUUID().slice(0, 8)}`;

      expect(await deps.username()).toBeNull();
      expect(await claimUsername(deps, name.toUpperCase())).toBe(name);
      expect(await deps.username()).toBe(name);
      await expect(deps.claim("admin")).rejects.toThrow("invalid or reserved username");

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
});
