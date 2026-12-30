import { createRequire } from "node:module";
import { configure, getConfig } from "@testing-library/dom";
import { cleanup } from "@testing-library/react";
// import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, vi } from "vitest";
// type CommandHandler = (args?: Record<string, unknown>) => unknown | Promise<unknown>;
// type EventHandler<T = unknown> = (event: { payload: T }) => void;

class ResizeObserverMock implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
}

// jsdom has no workers. The app's own worker checks plugins; run that check on this thread.
globalThis.Worker = class extends EventTarget {
  postMessage(fields: Record<string, string>) {
    import("../src/lib/plugin-scan").then(({ scanPack }) =>
      this.dispatchEvent(new MessageEvent("message", { data: scanPack(fields) })),
    );
  }
  terminate() {}
} as unknown as typeof Worker;

// jsdom has no `matchMedia`. `sonner`'s `<Toaster/>` (mounted in `src/App.tsx`) reads it
// unconditionally on mount to watch the OS dark-mode preference, so a missing stub crashes
// any test that renders the app's "wiki open" branch.
if (typeof globalThis.matchMedia === "undefined") {
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof globalThis.matchMedia;
}

// jsdom's postMessage leaves `event.source` null. A browser sets the posting window, and the
// shell ignores other senders. Tests and the shell both post here from this window.
globalThis.postMessage = ((data: unknown) =>
  setTimeout(() => {
    window.dispatchEvent(new MessageEvent("message", { data, source: window }));
  }, 0)) as typeof globalThis.postMessage;

// jsdom has no layout engine, so it never implements the coordinate/rect APIs that
// depend on one (Range.getClientRects/getBoundingClientRect, document.elementFromPoint).
// ProseMirror (inside the wiki iframe — see tests/wiki-iframe-preload.js for its own
// copy of this) and Radix UI positioning (in this outer shell document) call these
// unconditionally, so a missing method throws a real TypeError instead of degrading
// gracefully. These stubs return the "no layout info available" answer so call sites
// take their existing null/empty-safe fallback instead of crashing.
(function stubLayoutlessGeometryApis() {
  const rangeProto = globalThis.Range?.prototype as
    | (Range & { getClientRects?: () => DOMRectList; getBoundingClientRect?: () => DOMRect })
    | undefined;
  if (rangeProto && typeof rangeProto.getClientRects !== "function") {
    rangeProto.getClientRects = () => [] as unknown as DOMRectList;
  }
  if (rangeProto && typeof rangeProto.getBoundingClientRect !== "function") {
    rangeProto.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }) as DOMRect;
  }
  const doc = globalThis.document as
    | (Document & { elementFromPoint?: () => Element | null; caretPositionFromPoint?: () => unknown })
    | undefined;
  if (doc && typeof doc.elementFromPoint !== "function") {
    doc.elementFromPoint = () => null;
  }
  if (doc && typeof doc.caretPositionFromPoint !== "function") {
    doc.caretPositionFromPoint = () => null;
  }
})();

// jsdom VirtualConsole forwards CSS parse failures as console.error(stack, fullSheetText).
// rrweb-cssom cannot parse Tailwind v4; omit the sheet body from test output (same as
// VirtualConsole.sendTo(..., { omitJSDOMErrors: true }), which we cannot put in vitest.config
// because VirtualConsole is not structured-cloneable into pool workers).
(function suppressJdomStylesheetParseSpam() {
  const orig = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    if (
      args.length >= 2 &&
      typeof args[0] === "string" &&
      typeof args[1] === "string" &&
      args[0].includes("Could not parse CSS stylesheet") &&
      args[1].length > 500 &&
      args[1].includes("/*! tailwindcss")
    ) {
      orig(args[0], `[vitest] omitted ${args[1].length} chars of stylesheet (jsdom cannot parse Tailwind v4 CSS)`);
      return;
    }
    orig(...args);
  };
})();

const require = createRequire(import.meta.url);
const tauriTest = require("../src-tauri/target/index.cjs");

type CommandHandler = (args?: Record<string, unknown>) => unknown | Promise<unknown>;
const commandHandlers = new Map<string, CommandHandler>();

function tauriDispatch(command: string, args?: Record<string, unknown>): Promise<unknown> {
  const handler = commandHandlers.get(command);
  if (handler) return Promise.resolve(handler(args));
  return Promise.resolve(tauriTest.invoke(command, args));
}

vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriDispatch,
}));

type Listener = [event: string, handler: (event: { payload: unknown }) => void];

/** Listeners until their `unlisten` runs. Not a `vi.fn`, which keeps every handler, and with it each wiki. */
const listeners = new Set<Listener>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: (event: string, handler: Listener[1]) => {
    const listener: Listener = [event, handler];
    listeners.add(listener);
    return Promise.resolve(() => listeners.delete(listener));
  },
}));

/** The plugin bundles its own `@tauri-apps/api`, which the mocks above do not reach. */
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));

type JsdomWindow = { _document?: unknown; _currentOriginData: { windowsInSameOrigin: JsdomWindow[] } };

/**
 * jsdom lists every frame's window for `storage` events and never takes one off the list, so each
 * wiki a test boots stayed in memory, about 80 MB, until the whole file ended.
 */
function forgetClosedFrameWindows() {
  const { jsdom } = globalThis as unknown as { jsdom?: { window: JsdomWindow } };
  /* Some test files run in Node. */
  if (!jsdom) return;
  const windows = jsdom.window._currentOriginData.windowsInSameOrigin;
  /* `close()` deletes a window's document. */
  windows.splice(0, windows.length, ...windows.filter((each) => each._document));
}

let prevGetElementError: ReturnType<typeof getConfig>["getElementError"];
let prevAsyncUtilTimeout: number;

beforeEach(() => {
  /** Skip jsdom fetching `/wiki/index.html` → `http://localhost:3000/...` (no dev server); {@link tests/test-utils.ts} swaps in real HTML in `open()`. */
  (globalThis as unknown as Window & { __TIDDLY_WIKI_IFRAME_SRC__: string }).__TIDDLY_WIKI_IFRAME_SRC__ = "about:blank";

  const cfg = getConfig();
  prevGetElementError = cfg.getElementError;
  prevAsyncUtilTimeout = cfg.asyncUtilTimeout;
  // TW + shell boot in JSDOM often exceeds 1000ms; iframe DOM diagnostics can trip
  // Chai/loupe on cross-realm nodes unless getElementError skips pretty-printing.
  configure({
    asyncUtilTimeout: 15_000,
    getElementError(message) {
      const err = new Error(message ?? "Testing library error");
      err.name = "TestingLibraryElementError";
      return err;
    },
  });
});

afterEach(() => {
  // Testing Library does not unmount by itself here, and a tree left mounted fails the run once jsdom is gone.
  cleanup();
  forgetClosedFrameWindows();
  configure({
    getElementError: prevGetElementError,
    asyncUtilTimeout: prevAsyncUtilTimeout,
  });
});

export const emitEvent = (eventName: string, payload: unknown) => {
  for (const [event, handler] of Array.from(listeners)) if (event === eventName) handler({ payload });
};

export function setCommandHandler(command: string, handler: CommandHandler) {
  commandHandlers.set(command, handler);
}

export function resetTauriMocks() {
  commandHandlers.clear();
}

// const commandHandlers = new Map<string, CommandHandler>();
// const passthroughCommands = new Set<string>();
// const eventHandlers = new Map<string, Set<EventHandler>>();

// /** Mirrors Tauri `listen(..., { target: { kind: 'WebviewWindow', label } })` used by `WebviewWindow#getCurrent().listen`. */
// const webviewWindowHandlers = new Map<string, Map<string, Set<EventHandler>>>();

// let mockCurrentWebviewLabel = "main";

// /** Toggle which label `WebviewWindow.getCurrent()` reports (multi-window tests). */
// export function setMockCurrentWebviewLabel(label: string) {
//   mockCurrentWebviewLabel = label;p
// }

// export function emitEventToWebview<T>(label: string, eventName: string, payload: T) {
//   const byEvent = webviewWindowHandlers.get(label);
//   if (!byEvent) {
//     return;
//   }
//   const handlers = byEvent.get(eventName);
//   if (!handlers) {
//     return;
//   }
//   handlers.forEach((handler) => {
//     handler({ payload });
//   });
// }

// /** Same routing as `invoke` mock; used by `window.__TAURI_INTERNALS__` (wiki iframe bridge). */
// function tauriDispatch(command: string, args?: Record<string, unknown>): Promise<unknown> {
//   const handler = commandHandlers.get(command);
//   if (handler) {
//     return Promise.resolve(handler(args));
//   }
//   if (passthroughCommands.has(command)) {
//     return tauriTest.invoke(command, args);
//   }
//   return Promise.reject(new Error(`No mock handler registered for ${command}`));
// }

// expect.extend(matchers);

// export function setCommandHandler(command: string, handler: CommandHandler) {
//   commandHandlers.set(command, handler);
// }

// export function emitEvent<T>(eventName: string, payload: T) {
//   const handlers = eventHandlers.get(eventName);
//   if (handlers) {
//     handlers.forEach((handler) => {
//       handler({ payload });
//     });
//   }
//   /** Shell events use per-webview listeners (see `src/app/bridge.ts`). Default frame is `main`. */
//   emitEventToWebview(mockCurrentWebviewLabel, eventName, payload);
// }

// define mock for tauri internals on window
// if (typeof globalThis !== "undefined" && typeof (globalThis as { window?: Window }).window !== "undefined") {
//   const w = (globalThis as { window: Window & { __TAURI_INTERNALS__?: unknown } }).window;
//   w.__TAURI_INTERNALS__ = {
//     invoke: (command: string, args: unknown) =>
//       tauriDispatch(command, args as Record<string, unknown> | undefined),
//   };
// }

// vi.mock("@tauri-apps/api/event", () => ({
//   listen: (eventName: string, handler: EventHandler) => {
//     const handlers = eventHandlers.get(eventName) ?? new Set<EventHandler>();
//     handlers.add(handler);
//     eventHandlers.set(eventName, handlers);
//     return Promise.resolve(() => {
//       handlers.delete(handler);
//     });
//   },
// }));

// vi.mock("@tauri-apps/api/webviewWindow", () => ({
//   WebviewWindow: class MockWebviewWindow {
//     label: string;
//     constructor(label: string) {
//       this.label = label;
//     }
//     static getCurrent() {
//       return new MockWebviewWindow(mockCurrentWebviewLabel);
//     }
//     listen(eventName: string, handler: EventHandler) {
//       let byEvent = webviewWindowHandlers.get(this.label);
//       if (!byEvent) {
//         byEvent = new Map();
//         webviewWindowHandlers.set(this.label, byEvent);
//       }
//       const handlers = byEvent.get(eventName) ?? new Set<EventHandler>();
//       handlers.add(handler);
//       byEvent.set(eventName, handlers);
//       return Promise.resolve(() => {
//         handlers.delete(handler);
//       });
//     }
//   },
// }));
