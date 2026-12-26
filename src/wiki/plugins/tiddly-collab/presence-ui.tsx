import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { CollabMember } from "../../../lib/api";
import { EDITING_CHANGE_EVENT, EDITING_OVERLAY_ATTR, EDITING_SLOT_ATTR } from "../lib/editing-overlay";
import { getPeers, subscribePeers, type Peer } from "./presence";

type MembersBridge = { collab_members?: () => Promise<CollabMember[]> };
declare const window: Window &
  typeof globalThis & { __TW_TAURI_BRIDGE__?: MembersBridge; parent: { __TW_TAURI_BRIDGE__?: MembersBridge } };

const usePeers = () => useSyncExternalStore(subscribePeers, getPeers);

/** Members by user id; loads again when a peer is not among them yet. */
const useMembers = (peers: Peer[]) => {
  const [members, setMembers] = useState<Map<string, CollabMember>>(new Map());
  const missing = peers.some((peer) => !members.has(peer.userId));
  useEffect(() => {
    // Peers can arrive while the frame still loads, before it has its own bridge.
    const load = (window.__TW_TAURI_BRIDGE__ ?? window.parent.__TW_TAURI_BRIDGE__)?.collab_members;
    if (!missing || !load) return;
    let live = true;
    load().then(
      (list) => live && setMembers(new Map(list.map((m) => [m.userId, m]))),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [missing]);
  return members;
};

const unique = (peers: Peer[]) => [...new Map(peers.map((peer) => [peer.userId, peer])).values()];

const initials = (name: string) => {
  const words = name
    .split("@")[0]
    .split(/[\s._-]+/)
    .filter(Boolean);
  return (
    words
      .slice(0, 2)
      .map((word) => word[0].toUpperCase())
      .join("") || "?"
  );
};

const listNames = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Other people with the wiki open, as initials in the header. */
export function PeerAvatars(): ReactElement | null {
  const peers = usePeers();
  const members = useMembers(peers);
  const others = unique(peers).filter((peer) => !members.get(peer.userId)?.isMe);
  if (others.length === 0) return null;
  const names = others.map((peer) => members.get(peer.userId)?.displayName ?? "Someone");
  return (
    <div role="group" aria-label={`Also here: ${names.join(", ")}`} className="flex items-center gap-1 px-1">
      {names.map((name, i) => (
        <span
          key={others[i].userId}
          title={name}
          className="bg-muted text-foreground ring-background flex size-6 items-center justify-center rounded-full text-[10px] font-medium ring-2"
        >
          {initials(name)}
        </span>
      ))}
    </div>
  );
}

/** Above a tiddler's body while someone else edits it. `whole`: the note syncs as one value, such as a drawing. */
export function EditingNotice({ title, whole }: { title: string; whole?: boolean }): ReactElement | null {
  const peers = usePeers();
  const members = useMembers(peers);
  const editors = unique(peers.filter((peer) => peer.editing === title));
  if (editors.length === 0) return null;
  const others = editors.filter((peer) => !members.get(peer.userId)?.isMe);
  const names = others.map((peer) => members.get(peer.userId)?.displayName ?? "Someone");
  const meToo = others.length < editors.length;
  const who =
    names.length === 0
      ? "You are editing this on another device."
      : `${listNames(meToo ? [...names, "you on another device"] : names)} ${names.length + (meToo ? 1 : 0) > 1 ? "are" : "is"} editing this.`;
  return (
    <p role="status" className="bg-muted text-muted-foreground mb-2 rounded-md px-3 py-1.5 text-xs">
      {who}{" "}
      {whole
        ? "Changes here do not merge: one version can replace the other."
        : "Changes merge, but you may overwrite each other's wording."}
    </p>
  );
}

/** Puts the editing notice in the top bar of an open full-screen editor. */
export const showOverlayNotices = (doc: Document, draftOf: (title: string) => string | undefined) => {
  const roots = new Map<Element, Root>();
  doc.addEventListener(EDITING_CHANGE_EVENT, () => {
    for (const [slot, root] of roots) {
      if (slot.isConnected) continue;
      roots.delete(slot);
      root.unmount();
    }
    for (const slot of doc.querySelectorAll(`[${EDITING_OVERLAY_ATTR}] [${EDITING_SLOT_ATTR}]`)) {
      const title = slot.closest(`[${EDITING_OVERLAY_ATTR}]`)?.getAttribute(EDITING_OVERLAY_ATTR) ?? "";
      const root = roots.get(slot) ?? createRoot(slot);
      roots.set(slot, root);
      root.render(<EditingNotice title={draftOf(title) ?? title} whole />);
    }
  });
};
