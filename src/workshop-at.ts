export type Point = { x: number; y: number };

/**
 * A native drop's position in CSS pixels. Tauri calls it physical, but only Windows (WebView2) sends
 * screen pixels, which `devicePixelRatio` covers together with the app's zoom. macOS (wry's
 * `draggingLocation`) and Linux (GTK widget coordinates) send points that the zoom does not change.
 */
export const cssPoint = ({ x, y }: Point, zoomPercent: number): Point => {
  const scale = navigator.userAgent.includes("Windows") ? window.devicePixelRatio : zoomPercent / 100;
  return { x: x / scale, y: y / scale };
};

/** The wiki frame's window when the point is on a plugin open in the workshop, not just on the same page. */
export const workshopAt = (frame: HTMLIFrameElement | null, { x, y }: Point): Window | null => {
  if (!frame || document.elementFromPoint(x, y) !== frame) return null;
  const { left, top } = frame.getBoundingClientRect();
  const hit = frame.contentDocument?.elementFromPoint(x - left, y - top);
  return hit?.closest(".tiddly-workshop") ? frame.contentWindow : null;
};
