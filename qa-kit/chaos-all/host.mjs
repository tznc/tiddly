// Child process holding the real Rust core (N-API). One per wiki; kill it to "quit the app".
// stdout/stderr (Rust logs) go to a log file; replies go over IPC.
import { createRequire } from "node:module";
const R = new URL(".", import.meta.url).pathname;
const core = createRequire(R + "src/package.json")(R + "src/src-tauri/target/index.cjs");
process.on("message", async ({ id, cmd, args }) => {
  try {
    const value = await core.invoke(cmd, args ?? {});
    process.send({ id, ok: true, value: value === undefined ? null : value });
  } catch (error) {
    process.send({ id, ok: false, error: String(error?.message ?? error) });
  }
});
process.on("disconnect", () => process.exit(0));
