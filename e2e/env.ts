import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

/** The app built with `npm run build:app` (`--features e2e`). */
export const appBinary =
  process.env.TIDDLY_E2E_BIN ??
  join(
    process.env.CARGO_TARGET_DIR ?? join(repoRoot, "src-tauri", "target"),
    "debug",
    "tiddly",
  );

/** Where `capture` writes screenshots and their expectations. */
export const shotsDir = process.env.QA_OUT ?? join(here, ".shots");
