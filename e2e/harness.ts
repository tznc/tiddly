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

export interface Running {
  proc: ChildProcess;
  client: PluginClient;
  page: TauriPage;
  root: string;
}

export async function launch(name: string): Promise<Running> {
  const root = mkdtempSync(join(tmpdir(), `tiddly-e2e-${name}-`));
  const home = join(root, "home");
  // `chooseFolder` writes its bookmark here. GTK watches the folder from the start.
  mkdirSync(join(home, ".config/gtk-3.0"), { recursive: true });
  const socket = join(root, "pw.sock");
  const log = createWriteStream(join(root, "app.log"));
  const proc = spawn(appBinary, [], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      HOME: home,
      XDG_DATA_HOME: join(home, ".local/share"),
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_CACHE_HOME: join(home, ".cache"),
      TIDDLY_E2E_SOCKET: socket,
      // GTK calls the desktop portal over the message bus at startup. The portal
      // never answers on a CI runner, so each launch would wait 25 s for it.
      DBUS_SESSION_BUS_ADDRESS: "disabled:",
    },
  });
  proc.stdout?.pipe(log);
  proc.stderr?.pipe(log);
  await expect
    .poll(() => existsSync(socket) || exited(proc), { message: "the plugin socket appears", timeout: 30_000 })
    .toBe(true);
  if (exited(proc)) throw new Error(`the app exited (${proc.exitCode ?? proc.signalCode}); see ${root}/app.log`);
  const client = new PluginClient(socket);
  await client.connect();
  const page = new TauriPage(client);
  // The socket opens before the window does. Until then `evaluate` throws, which `expect.poll` does not retry.
  await expect(async () => {
    expect(await page.evaluate<string>("document.readyState"), "the shell loads").toBe("complete");
  }).toPass({ timeout: 30_000 });
  return { proc, client, page, root };
}

export async function stop(running: Running | undefined): Promise<void> {
  if (!running) return;
  running.client.disconnect();
  const { proc } = running;
  if (!exited(proc)) {
    proc.kill("SIGTERM");
    await new Promise((resolve) => proc.once("exit", resolve));
  }
}

export function handle(get: () => Running | undefined): App {
  const need = (): Running => {
    const running = get();
    if (!running) throw new Error("the app is not running (beforeAll failed?)");
    return running;
  };
  return {
    get page() {
      return need().page;
    },
    get root() {
      return need().root;
    },
    get pid() {
      return need().proc.pid as number;
    },
    folder(folderName: string) {
      const dir = join(need().root, folderName);
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    log() {
      return readFileSync(join(need().root, "app.log"), "utf8");
    },
  };
}

/**
 * Starts one app for the spec file and stops it after the last test. The
 * tests in the file share it and run in order.
 */
export function useApp(name: string): App {
  return useApps([name])[0] as App;
}

/**
 * Starts one app per name, each with its own home and app data, as separate
 * devices would have. They share the spec file's tests, which run in order.
 */
export function useApps(names: string[]): App[] {
  test.describe.configure({ mode: "serial" });
  const running: (Running | undefined)[] = names.map(() => undefined);

  test.beforeAll(async () => {
    test.setTimeout(60_000 * names.length);
    for (const [i, name] of names.entries()) running[i] = await launch(name);
  });

  test.afterAll(async () => {
    await Promise.all(running.map(stop));
  });

  return names.map((_, i) => handle(() => running[i]));
}
