import { createRequire } from "node:module";
import * as matchers from "@testing-library/jest-dom/matchers";
import { expect, vi } from "vitest";

type CommandHandler = (args?: Record<string, unknown>) => unknown | Promise<unknown>;
type EventHandler<T = unknown> = (event: { payload: T }) => void;

const require = createRequire(import.meta.url);

const commandHandlers = new Map<string, CommandHandler>();
const passthroughCommands = new Set<string>();
const eventHandlers = new Map<string, Set<EventHandler>>();

/** Mirrors Tauri `listen(..., { target: { kind: 'WebviewWindow', label } })` used by `WebviewWindow#getCurrent().listen`. */
const webviewWindowHandlers = new Map<string, Map<string, Set<EventHandler>>>();

let mockCurrentWebviewLabel = "main";

/** Toggle which label `WebviewWindow.getCurrent()` reports (multi-window tests). */
export function setMockCurrentWebviewLabel(label: string) {
  mockCurrentWebviewLabel = label;
}

export function emitEventToWebview<T>(label: string, eventName: string, payload: T) {
  const byEvent = webviewWindowHandlers.get(label);
  if (!byEvent) {
    return;
  }
  const handlers = byEvent.get(eventName);
  if (!handlers) {
    return;
  }
  handlers.forEach((handler) => {
    handler({ payload });
  });
}

export const tauriTest = require("../src-tauri/target/index.cjs") as {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
};

/** Same routing as `invoke` mock; used by `window.__TAURI_INTERNALS__` (wiki iframe bridge). */
function tauriDispatch(command: string, args?: Record<string, unknown>): Promise<unknown> {
  const handler = commandHandlers.get(command);
  if (handler) {
    return Promise.resolve(handler(args));
  }
  if (passthroughCommands.has(command)) {
    return tauriTest.invoke(command, args);
  }
  return Promise.reject(new Error(`No mock handler registered for ${command}`));
}

expect.extend(matchers);

export function setCommandHandler(command: string, handler: CommandHandler) {
  commandHandlers.set(command, handler);
}

export function setPassthroughCommand(command: string, enabled = true) {
  if (enabled) {
    passthroughCommands.add(command);
    return;
  }
  passthroughCommands.delete(command);
}

export function resetTauriMocks() {
  commandHandlers.clear();
  passthroughCommands.clear();
  eventHandlers.clear();
  webviewWindowHandlers.clear();
  mockCurrentWebviewLabel = "main";
  // Defaults for wiki IPC when <Wiki /> mounts (integration tests override with real/passthrough).
  commandHandlers.set("tw_get_status", () =>
    Promise.resolve({
      username: "local",
      anonymous: false,
      readOnly: false,
      space: { recipe: "default" },
      wikiRootPath: "/mock/wiki",
    }),
  );
  commandHandlers.set("tw_get_skinny_tiddlers", () => Promise.resolve([]));
  commandHandlers.set("tw_reload_wiki_store", () => Promise.resolve(undefined));
  commandHandlers.set("tw_get_tiddler", (args) => {
    const title = (args as { title?: string })?.title;
    return Promise.reject(new Error(`tw_get_tiddler not stubbed (title: ${String(title)})`));
  });
  commandHandlers.set("tw_put_tiddler", () => Promise.reject(new Error("tw_put_tiddler not stubbed")));
  commandHandlers.set("tw_delete_tiddler", () => Promise.resolve(undefined));
  commandHandlers.set("semantic_search", () => Promise.resolve({ results: [] }));
  commandHandlers.set("rag_index_status", () =>
    Promise.resolve({
      ready: true,
      docsIndexed: 0,
      chunksIndexed: 0,
      lastIndexedAt: "19700101000000000",
      mode: "incremental",
    }),
  );
  commandHandlers.set("rag_reindex", () => Promise.resolve({ status: "completed" }));
}

export function resetRealTauriState() {
  return tauriTest.invoke("test_reset_state", {});
}

export function emitEvent<T>(eventName: string, payload: T) {
  const handlers = eventHandlers.get(eventName);
  if (handlers) {
    handlers.forEach((handler) => {
      handler({ payload });
    });
  }
  /** Shell events use per-webview listeners (see `src/app/bridge.ts`). Default frame is `main`. */
  emitEventToWebview(mockCurrentWebviewLabel, eventName, payload);
}

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (command: string, args?: Record<string, unknown>) => tauriDispatch(command, args),
}));

if (typeof globalThis !== "undefined" && typeof (globalThis as { window?: Window }).window !== "undefined") {
  const w = (globalThis as { window: Window & { __TAURI_INTERNALS__?: unknown } }).window;
  w.__TAURI_INTERNALS__ = {
    invoke: (command: string, args: unknown) =>
      tauriDispatch(command, args as Record<string, unknown> | undefined),
  };
}

vi.mock("@tauri-apps/api/event", () => ({
  listen: (eventName: string, handler: EventHandler) => {
    const handlers = eventHandlers.get(eventName) ?? new Set<EventHandler>();
    handlers.add(handler);
    eventHandlers.set(eventName, handlers);
    return Promise.resolve(() => {
      handlers.delete(handler);
    });
  },
}));

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: class MockWebviewWindow {
    label: string;
    constructor(label: string) {
      this.label = label;
    }
    static getCurrent() {
      return new MockWebviewWindow(mockCurrentWebviewLabel);
    }
    listen(eventName: string, handler: EventHandler) {
      let byEvent = webviewWindowHandlers.get(this.label);
      if (!byEvent) {
        byEvent = new Map();
        webviewWindowHandlers.set(this.label, byEvent);
      }
      const handlers = byEvent.get(eventName) ?? new Set<EventHandler>();
      handlers.add(handler);
      byEvent.set(eventName, handlers);
      return Promise.resolve(() => {
        handlers.delete(handler);
      });
    }
  },
}));
