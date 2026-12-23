// @vitest-environment node
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { supabasePublishDeps } from "./deps";

describe("supabasePublishDeps", () => {
  it("needs the wiki iframe to build", () => {
    const user = createClient("http://127.0.0.1:54321", "anon-key");
    expect(() => supabasePublishDeps(user, () => null).tw()).toThrow("Open the wiki first");
  });
});
