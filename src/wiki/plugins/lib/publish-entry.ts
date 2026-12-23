// The ways to open the shell's Publish dialog from inside the wiki.
declare const window: Window & { __TW_TAURI_BRIDGE__?: { can_publish?: () => boolean } };

export const PUBLISH_LABEL = "Publish to the web…";

export const canPublish = (): boolean => window.__TW_TAURI_BRIDGE__?.can_publish?.() ?? false;

export const openPublish = (): void => window.parent.postMessage({ type: "tiddly:open-publish" }, "*");
