/** Keeps the native page view on its place in the pane. */
import { type RefObject, useEffect, useRef, useState } from "react";
import type { BrowserBounds, BrowserEvent } from "../../../lib/api";
import type { ToPage } from "./messages";

/** The part of the app's bridge that shows web pages. */
export type BrowserBridge = {
  browser_open(url: string, bounds: BrowserBounds, script: string): Promise<void>;
  browser_place(bounds: BrowserBounds | null): Promise<void>;
  browser_go(to: "back" | "forward" | "reload"): Promise<void>;
  browser_send(message: ToPage): Promise<void>;
  browser_snapshot(): Promise<string>;
  browser_close(): Promise<void>;
  /** Opens an https address in the system browser. */
  calendar_open_url(url: string): Promise<void>;
  browser_subscribe(handler: (event: BrowserEvent) => void): () => void;
};

const POLL_MS = 100;
/** Where to look for something over the page, as parts of its width and height. */
const SAMPLES = [0.02, 0.25, 0.5, 0.75, 0.98];

const isCovered = (place: Element, { left, top, width, height }: DOMRect): boolean => {
  const frame = window.frameElement;
  const shell = frame?.ownerDocument;
  const at = frame?.getBoundingClientRect();
  return SAMPLES.some((x) =>
    SAMPLES.some((y) => {
      const [left_, top_] = [left + width * x, top + height * y];
      const hit = document.elementFromPoint(left_, top_);
      if (!hit || !place.contains(hit)) return true;
      return at && shell ? shell.elementFromPoint(at.left + left_, at.top + top_) !== frame : false;
    }),
  );
};

/** Null when the page cannot show: the view lies over all HTML, so a menu or dialog there would be hidden. */
const boundsOf = (place: Element | null): BrowserBounds | null => {
  const box = place?.getBoundingClientRect();
  if (!place || !box || box.width < 1 || box.height < 1 || isCovered(place, box)) return null;
  const at = window.frameElement?.getBoundingClientRect();
  return { x: box.left + (at?.left ?? 0), y: box.top + (at?.top ?? 0), width: box.width, height: box.height };
};

export const useNativeView = (
  bridge: BrowserBridge | undefined,
  place: RefObject<Element | null>,
  { href, asked }: { href: string; asked: string },
  script: string,
  /** Answers whether the page has to load. */
  onAsk: (href: string) => boolean,
): string => {
  const [error, setError] = useState("");
  const shown = useRef("");
  const ask = useRef(onAsk);
  ask.current = onAsk;

  useEffect(() => {
    if (!bridge || !href || !ask.current(href)) return;
    let isCurrent = true;
    setError("");
    const bounds = boundsOf(place.current);
    shown.current = JSON.stringify(bounds);
    bridge
      .browser_open(href, bounds ?? { x: 0, y: 0, width: 1, height: 1 }, script)
      .then(() => (bounds ? undefined : bridge.browser_place(null)))
      .catch((reason: unknown) => isCurrent && setError(String(reason)));
    return () => {
      isCurrent = false;
    };
  }, [bridge, href, asked, script, place]);

  useEffect(() => {
    if (!bridge) return;
    const follow = () => {
      const bounds = boundsOf(place.current);
      const next = JSON.stringify(bounds);
      if (!shown.current || next === shown.current) return;
      shown.current = next;
      void bridge.browser_place(bounds).catch(() => {});
    };
    const timer = window.setInterval(follow, POLL_MS);
    window.addEventListener("resize", follow);
    const close = () => void bridge.browser_close().catch(() => {});
    // The wiki's frame can go away without the pane being closed first.
    window.addEventListener("pagehide", close);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", follow);
      window.removeEventListener("pagehide", close);
      close();
    };
  }, [bridge, place]);

  return error;
};
