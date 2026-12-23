// Stock @playwright/test driving the real app through tauri-plugin-playwright.
// No browser is launched: each spec starts its own app (`harness.ts`) and
// talks to it over the plugin's Unix socket. See README.md.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  // tests/: critical user flows. CI runs them (`npm test`) and they must pass.
  // tests/supabase/ needs the local Supabase stack: `npm run test:supabase` runs it.
  // qa/: ad-hoc checks and screenshots for local QA (`npm run qa`). CI skips them.
  projects: [
    { name: "critical", testDir: "./tests", testIgnore: "supabase/**" },
    { name: "qa", testDir: "./qa" },
  ],
  // One X display, native dialogs found by window name: one app at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: "list",
});
