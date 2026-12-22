import { configDefaults, defineConfig } from "vitest/config";
import base from "./vitest.config";

// The suites that run against the local Supabase stack (`npx supabase start`).
// They fail when TIDDLY_SUPABASE_URL is unset, so the default run leaves them out.
export default defineConfig({
  test: {
    ...base.test,
    include: ["tests/supabase/**/*.test.ts"],
    exclude: [...configDefaults.exclude],
  },
});
