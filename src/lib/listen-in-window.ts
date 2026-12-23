import { type EventCallback, listen } from "@tauri-apps/api/event";

import { windowLabel } from "./api";

/** Hears what Rust sends to this window. A plain `listen` also hears events meant for other windows. */
export const listenInWindow = <T>(event: string, handler: EventCallback<T>) =>
  listen<T>(event, handler, { target: windowLabel() });
