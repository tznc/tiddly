// Presence inside the wiki iframe. The shell owns the realtime channel and
// the keys; this side reports what this window edits and keeps the peers the
// shell posts back, for the avatars and the editing notice.

import { onShellMessage } from "../lib/messages";

export const PRESENCE_STATE_MESSAGE = "tiddly:presence-state";
export const PRESENCE_PEERS_MESSAGE = "tiddly:presence-peers";
export const PRESENCE_REQUEST_MESSAGE = "tiddly:presence-request";

export interface Peer {
  userId: string;
  editing: string | null;
}

let peers: Peer[] = [];
const listeners = new Set<() => void>();

export const getPeers = () => peers;
export const subscribePeers = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const setPeers = (next: Peer[]) => {
  peers = next;
  listeners.forEach((listener) => listener());
};

/** Peers as the shell sent them; anything malformed is skipped. */
const parsePeers = (raw: unknown): Peer[] => {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (typeof item?.userId !== "string" || typeof item?.state !== "string") return [];
    try {
      const { editing } = JSON.parse(item.state) as { editing?: unknown };
      return [{ userId: item.userId, editing: typeof editing === "string" ? editing : null }];
    } catch {
      return [];
    }
  });
};

/**
 * Keeps the peers the shell posts into this window, and asks for those it
 * posted before now. Returns a stop function.
 */
export const showPeers = (win: Window) => {
  const stop = onShellMessage((message) => {
    if (message.type === PRESENCE_PEERS_MESSAGE) setPeers(parsePeers(message.peers));
  }, win);
  win.parent.postMessage({ type: PRESENCE_REQUEST_MESSAGE }, "*");
  return stop;
};

const isEditable = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement &&
  (el.isContentEditable || el.getAttribute("contenteditable") === "true" || el.matches("input, textarea"));

/**
 * Posts `{ type: PRESENCE_STATE_MESSAGE, editing }` whenever the tiddler this
 * window edits changes. Editing means focus in an editable element inside a
 * tiddler frame; `draftOf` maps a draft's title to the tiddler it edits.
 */
export const reportEditing = (
  doc: Document,
  post: (message: { type: string; editing: string | null }) => void,
  draftOf: (title: string) => string | undefined,
) => {
  let current: string | null = null;
  const titleOf = (el: Element | null) => {
    if (!isEditable(el)) return null;
    const title = el.closest(".tc-tiddler-frame[data-tiddler-title]")?.getAttribute("data-tiddler-title");
    return title ? (draftOf(title) ?? title) : null;
  };
  const update = (title: string | null) => {
    if (title === current) return;
    current = title;
    post({ type: PRESENCE_STATE_MESSAGE, editing: title });
  };
  const onFocusIn = (event: FocusEvent) => update(titleOf(event.target as Element));
  // Focus moves through <body> on its way to the next element.
  const onFocusOut = () => setTimeout(() => update(titleOf(doc.activeElement)), 0);
  doc.addEventListener("focusin", onFocusIn);
  doc.addEventListener("focusout", onFocusOut);
  return () => {
    doc.removeEventListener("focusin", onFocusIn);
    doc.removeEventListener("focusout", onFocusOut);
  };
};
