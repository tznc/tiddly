import type { MouseEvent, ReactNode } from "react";
import { createPortal } from "react-dom";

type Open = (url: string) => void;

/**
 * Where a plugin's web links go: the preview says so itself, and in the app the shell opens the
 * system browser. Elsewhere, such as in an exported wiki, the link is left to the browser.
 */
const opener = (): Open | undefined => {
  const host = window as { __TIDDLY_OPEN_LINK__?: Open; __TW_TAURI_BRIDGE__?: unknown };
  if (host.__TIDDLY_OPEN_LINK__) return host.__TIDDLY_OPEN_LINK__;
  if (host.__TW_TAURI_BRIDGE__) return (url) => window.parent.postMessage({ type: "tiddly:open-link", url }, "*");
};

/** The http(s) address of the link that was clicked, or null, also for a link within the wiki. */
const webAddress = (target: EventTarget | null) => {
  const link = (target as Element | null)?.closest?.("a, area");
  const href = link?.getAttribute("href") ?? link?.getAttribute("xlink:href") ?? "";
  try {
    // A relative address is not a URL by itself, so it throws here.
    const url = new URL(href.replace(/^\s*\/\//, "https://"));
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
};

const follow = ({ nativeEvent }: MouseEvent) => {
  const url = webAddress(nativeEvent.target);
  const open = opener();
  // The plugin's own handler can take the click for itself.
  if (!url || !open || nativeEvent.defaultPrevented) return;
  nativeEvent.preventDefault();
  open(url);
};

const followMiddle = (event: MouseEvent) => {
  if (event.button === 1) follow(event);
};

/** A plugin that stops the click keeps it from `follow`, so the link is followed from there. */
const watchStop = (event: MouseEvent) => {
  const { nativeEvent } = event;
  const stop = nativeEvent.stopPropagation;
  nativeEvent.stopPropagation = () => {
    stop.call(nativeEvent);
    const url = webAddress(nativeEvent.target);
    const open = opener();
    if (!url || !open || nativeEvent.defaultPrevented || (event.type === "auxclick" && event.button !== 1)) return;
    nativeEvent.preventDefault();
    // The plugin's own `preventDefault` may come after this.
    let isTaken = false;
    nativeEvent.preventDefault = () => {
      isTaken = true;
    };
    window.setTimeout(() => isTaken || open(url));
  };
};

/**
 * Renders `children` into `into` and keeps their web links from replacing the wiki. The handlers
 * follow React's tree, so they also get the clicks in a dialog, which is elsewhere in the page.
 */
export const WebLinks = ({ into, children }: { into: Element; children: ReactNode }) => (
  <span onClickCapture={watchStop} onClick={follow} onAuxClickCapture={watchStop} onAuxClick={followMiddle}>
    {createPortal(children, into)}
  </span>
);
