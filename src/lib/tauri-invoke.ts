import {invoke} from "@tauri-apps/api/core";
/**
 * App will inject `__TAURI_INTERNALS__` on the webview host. Nested iframes must use the window
 */

type TauriInternals = {
  invoke: (command: string, payload: unknown, options?: unknown) => Promise<unknown>;
};

type WindowWithTauriInternals = Window & { __TAURI_INTERNALS__?: TauriInternals };

export const tauriInvoke = <T>(
  cmd: string,
  args: Record<string, unknown> = {},
): Promise<T> => {
  const internals = (window as WindowWithTauriInternals).__TAURI_INTERNALS__;
  if (!internals) {
    // likely parent window, use normal invoke
    return invoke(cmd, args);
  }
  return internals.invoke(cmd, args) as Promise<T>;
};
