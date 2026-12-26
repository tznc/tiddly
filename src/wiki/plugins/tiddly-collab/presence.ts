// Presence inside the wiki iframe. The shell owns the realtime channel and
// the keys; this side reports what this window edits and keeps the peers the
// shell posts back, for the avatars and the editing notice.

import { EDITING_CHANGE_EVENT, EDITING_OVERLAY_ATTR } from "../lib/editing-overlay";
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
  (el.isContentEditable ||
    el.getAttribute("contenteditable") === "true" ||
    el.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="search"], [role="combobox"])'));

/**
 * Posts `{ type: PRESENCE_STATE_MESSAGE, editing }` whenever the tiddler this
 * window edits changes. Editing means focus in an editable element inside a
 * tiddler frame or an embedded editor, outside system (`$:/`) pages; `draftOf` maps a draft's title to the tiddler it
 * edits. An open full-screen editor counts as editing its note, wherever the focus is.
 */
export const reportEditing = (
  doc: Document,
  post: (message: { type: string; editing: string | null }) => void,
  draftOf: (title: string) => string | undefined,
) => {
  let current: string | null = null;
  // The editor takes the focus to tick a task box or radio button. That is not editing until the next key or press.
  let ticked = false;
  const titleOf = (el: Element | null) => {
    let title = doc.querySelector(`[${EDITING_OVERLAY_ATTR}]`)?.getAttribute(EDITING_OVERLAY_ATTR);
    if (!title) {
      if (ticked || !isEditable(el)) return null;
      // A page that embeds editors, like the Journal, marks each one with `data-editing-title`.
      const frame = el.closest("[data-editing-title], .tc-tiddler-frame[data-tiddler-title]");
      title = frame?.getAttribute("data-editing-title") ?? frame?.getAttribute("data-tiddler-title");
    }
    const note = title ? (draftOf(title) ?? title) : null;
    return note?.startsWith("$:/") ? null : note;
  };
  const update = (title: string | null) => {
    if (title === current) return;
    current = title;
    post({ type: PRESENCE_STATE_MESSAGE, editing: title });
  };
  const onFocusIn = (event: FocusEvent) => update(titleOf(event.target as Element));
  // Focus moves through <body> on its way to the next element.
  const onFocusOut = () => setTimeout(() => update(titleOf(doc.activeElement)), 0);
  const onPress = (event: Event) => {
    const target = event.target as Element;
    const toggle = '[type="checkbox"], [type="radio"]';
    ticked = !!target.matches?.(toggle) || !!target.closest?.("label")?.querySelector(toggle);
    // A press or key in an editor that already has the focus fires no focusin.
    if (!ticked) setTimeout(() => update(titleOf(doc.activeElement)), 0);
  };
  const onOverlay = () => update(titleOf(doc.activeElement));
  doc.addEventListener(EDITING_CHANGE_EVENT, onOverlay);
  doc.addEventListener("pointerdown", onPress, true);
  doc.addEventListener("keydown", onPress, true);
  doc.addEventListener("focusin", onFocusIn);
  doc.addEventListener("focusout", onFocusOut);
  return () => {
    doc.removeEventListener(EDITING_CHANGE_EVENT, onOverlay);
    doc.removeEventListener("pointerdown", onPress, true);
    doc.removeEventListener("keydown", onPress, true);
    doc.removeEventListener("focusin", onFocusIn);
    doc.removeEventListener("focusout", onFocusOut);
  };
};
