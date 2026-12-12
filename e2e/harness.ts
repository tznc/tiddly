// Starts the real app for one spec file: a fresh home and app data dir, the
// binary built with `--features e2e`, and tauri-plugin-playwright listening
// on a Unix socket in the spec's temp dir.
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { PluginClient, TauriPage } from "@srsholmes/tauri-playwright";
import { appBinary } from "./env.ts";

export interface App {
  page: TauriPage;
  /** The app's process id: native windows are looked up by it. */
  pid: number;
  /** The spec's temp dir: `home/`, `app.log` and any wiki folders. */
  root: string;
  /** A new empty folder under `root`. */
  folder(name: string): string;
  /** Everything the app printed so far. */
  log(): string;
}

function exited(app: ChildProcess): boolean {
  return app.exitCode !== null || app.signalCode !== null;
}

/**
 * Starts one app for the spec file and stops it after the last test. The
 * tests in the file share it and run in order.
 */
export function useApp(name: string): App {
  test.describe.configure({ mode: "serial" });
  let proc: ChildProcess | undefined;
  let client: PluginClient | undefined;
  const state: { page?: TauriPage; root?: string; pid?: number } = {};

  test.beforeAll(async () => {
    test.setTimeout(60_000);
    const root = mkdtempSync(join(tmpdir(), `tiddly-e2e-${name}-`));
    const home = join(root, "home");
    mkdirSync(home);
    const socket = join(root, "pw.sock");
    const log = createWriteStream(join(root, "app.log"));
    proc = spawn(appBinary, [], {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        HOME: home,
        XDG_DATA_HOME: join(home, ".local/share"),
        XDG_CONFIG_HOME: join(home, ".config"),
        XDG_CACHE_HOME: join(home, ".cache"),
        TIDDLY_E2E_SOCKET: socket,
      },
    });
    proc.stdout?.pipe(log);
    proc.stderr?.pipe(log);
    const app = proc;
    await expect
      .poll(() => existsSync(socket) || exited(app), { message: "the plugin socket appears", timeout: 30_000 })
      .toBe(true);
    if (exited(app)) throw new Error(`the app exited (${app.exitCode ?? app.signalCode}); see ${root}/app.log`);
    client = new PluginClient(socket);
    await client.connect();
    const page = new TauriPage(client);
    await expect
      .poll(() => page.evaluate<string>("document.readyState"), { message: "the shell loads" })
      .toBe("complete");
    state.page = page;
    state.root = root;
    state.pid = app.pid;
  });

  test.afterAll(async () => {
    client?.disconnect();
    if (proc && !exited(proc)) {
      proc.kill("SIGTERM");
      await new Promise((resolve) => proc?.once("exit", resolve));
    }
  });

  const need = <T>(value: T | undefined): T => {
    if (value === undefined) throw new Error("the app is not running (beforeAll failed?)");
    return value;
  };
  return {
    get page() {
      return need(state.page);
    },
    get root() {
      return need(state.root);
    },
    get pid() {
      return need(state.pid);
    },
    folder(folderName: string) {
      const dir = join(need(state.root), folderName);
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    log() {
      return readFileSync(join(need(state.root), "app.log"), "utf8");
    },
  };
}
