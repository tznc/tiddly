import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";
import base from "./vitest.config";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

// Publishes a sample wiki to a pub.tiddly.app that runs on this computer
// (scripts/publish-replica) and reads it back in Chromium: `npm run test:publish`.
export default defineConfig({
  resolve: {
    alias: {
      "npm:@supabase/supabase-js@2": "@supabase/supabase-js",
      "npm:aws4fetch@1": path("cloudflare/pub-worker/node_modules/aws4fetch/dist/aws4fetch.esm.mjs"),
    },
  },
  test: {
    ...base.test,
    testTimeout: 90_000,
    globalSetup: "scripts/publish-replica/replica.ts",
    include: ["scripts/publish-replica/*.spec.tsx"],
    exclude: [],
    // No hosted project, whatever .env says.
    env: { VITE_SUPABASE_URL: "", VITE_SUPABASE_ANON_KEY: "" },
  },
});
