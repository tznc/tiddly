// The sync specs, against the local Supabase stack. See README.md, "Sync specs".
import { defineConfig } from "@playwright/test";
import base from "./playwright.config.ts";

export default defineConfig({
  ...base,
  testDir: "./tests/supabase",
  testIgnore: [],
});
