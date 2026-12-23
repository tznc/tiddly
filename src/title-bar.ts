import { listen } from "@tauri-apps/api/event";

import { titleBarDoubleClick, uiZoom, windowIsFullscreen, windowStartDragging } from "./lib/api";

/** Size of the wiki header (`.tb` in base.css), which stands in for the macOS title bar. */
const BAR_HEIGHT = 40;
/** From the left edge of the window to the right of the traffic lights, with a gap. */
const BUTTONS_WIDTH = 80;
/** On <html> while the traffic lights cover the top left corner of that document. */
const GAP_CLASS = "overlay-title-bar";
const NOT_DRAGGABLE =
  "a, button, input, select, textarea, label, summary, canvas, [contenteditable], [tabindex], " +
  "[role=group], [role=menu], [role=listbox], [role=dialog], [role=alertdialog]";

const holdsText = (element: Element) =>
  [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());

const isDragArea = (event: MouseEvent, barHeight: number) => {
  const target = event.target as Element;
  return (
    event.button === 0 &&
    !event.ctrlKey &&
    event.clientY < barHeight &&
    !target.closest(NOT_DRAGGABLE) &&
    !holdsText(target)
  );
};

/**
 * Makes the top of the page act as the macOS title bar. Tauri's own `data-tauri-drag-region`
 * runs in the main frame only and ignores the user's double-click setting, so this covers the
 * shell and, through `__TIDDLY_ATTACH_TITLE_BAR__`, the wiki iframe (title-bar-preload).
 * Does nothing unless the macOS build set `__TIDDLY_OVERLAY_TITLE_BAR__` (title_bar.rs).
 */
export const installTitleBar = (): (() => void) => {
  if (!window.__TIDDLY_OVERLAY_TITLE_BAR__) return () => {};
  let fullscreen = false;
  let barHeight = BAR_HEIGHT;
  let buttonsWidth = BUTTONS_WIDTH;
  let pressedAt: { x: number; y: number } | null = null;
  const updates = new Map<Window, () => void>();

  const onMouseDown = (event: MouseEvent) => {
    pressedAt = null;
    if (fullscreen || !isDragArea(event, barHeight)) return;
    event.preventDefault();
    if (event.detail === 1) void windowStartDragging();
    // Like the system title bar, a double click acts on release and only if the pointer stayed.
    if (event.detail === 2) pressedAt = { x: event.clientX, y: event.clientY };
  };
  const onMouseUp = (event: MouseEvent) => {
    if (pressedAt?.x === event.clientX && pressedAt.y === event.clientY) void titleBarDoubleClick();
    pressedAt = null;
  };

  const attach = (win: Window) => {
    const { documentElement } = win.document;
    const update = () => {
      // A banner above the wiki holds the lights instead of the wiki's header.
      const atTop = (win.frameElement?.getBoundingClientRect().top ?? 0) <= 0;
      documentElement.classList.toggle(GAP_CLASS, atTop && !fullscreen);
      documentElement.style.setProperty("--title-bar-height", `${barHeight}px`);
      documentElement.style.setProperty("--window-buttons-width", `${buttonsWidth}px`);
    };
    update();
    updates.set(win, update);
    win.addEventListener("mousedown", onMouseDown, true);
    win.addEventListener("mouseup", onMouseUp, true);
    if (!win.frameElement) return;
    const observer = new ResizeObserver(update);
    observer.observe(win.frameElement);
    win.addEventListener("pagehide", () => {
      observer.disconnect();
      updates.delete(win);
    });
  };

  const updateAll = () => {
    for (const update of updates.values()) update();
  };
  const readFullscreen = async () => {
    fullscreen = await windowIsFullscreen();
    updateAll();
  };
  /** The traffic lights do not zoom with the page, so their size in page pixels changes. */
  const setZoom = (percent: number) => {
    barHeight = Math.max(BAR_HEIGHT, (BAR_HEIGHT * 100) / percent);
    buttonsWidth = (BUTTONS_WIDTH * 100) / percent;
    updateAll();
  };

  attach(window);
  window.__TIDDLY_ATTACH_TITLE_BAR__ = attach;
  void readFullscreen();
  uiZoom().then(
    (percent) => setZoom(percent ?? 100),
    () => {},
  );
  const unlisteners = [
    listen("tauri://resize", () => void readFullscreen()),
    listen<number>("ui-zoom-changed", (event) => setZoom(event.payload)),
  ];

  return () => {
    delete window.__TIDDLY_ATTACH_TITLE_BAR__;
    window.removeEventListener("mousedown", onMouseDown, true);
    window.removeEventListener("mouseup", onMouseUp, true);
    document.documentElement.classList.remove(GAP_CLASS);
    for (const unlisten of unlisteners) void unlisten.then((stop) => stop());
  };
};
