/**
 * Tauri injects `__TAURI_INTERNALS__` on the webview host. Nested iframes must use the window
 * that actually has IPC — `@tauri-apps/api/core` `invoke` uses bare `window`, which breaks in child frames.
 */

export type TauriInternals = {
  invoke: (command: string, payload: unknown, options?: unknown) => Promise<unknown>;
};

export function readTauriInternals(w: Window): TauriInternals | undefined {
  return (w as Window & { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
}

/** Prefer the first frame among top → parent → self that has Tauri IPC. */
export function tauriHostWindow(): Window {
  const candidates: Window[] = [];
  if (typeof window !== "undefined") {
    if (window.top) {
      candidates.push(window.top);
    }
    if (window.parent && window.parent !== window) {
      candidates.push(window.parent);
    }
    candidates.push(window);
  }
  for (const w of candidates) {
    if (readTauriInternals(w)) {
      return w;
    }
  }
  return typeof window !== "undefined" ? window : (undefined as unknown as Window);
}

export function isTauriRuntime(): boolean {
  return !!readTauriInternals(tauriHostWindow());
}

export function tauriInvoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const internals = readTauriInternals(tauriHostWindow());
  if (!internals) {
    return Promise.reject(
      new Error(
        "Tauri IPC is not available. Run inside the Tauri app (e.g. `cargo tauri dev`), not a plain browser tab.",
      ),
    );
  }
  return internals.invoke(cmd, args) as Promise<T>;
}
