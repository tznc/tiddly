const MIN_DISTANCE = 60;
const MAX_MS = 500;

/** Text fields, drawings, drag handles and boxes that scroll sideways use the swipe themselves. */
const usesSwipe = (target: Element): boolean => {
  if (target.closest("input, textarea, select, canvas, [contenteditable='true']")) return true;
  // The drawer's own list is a few pixels too wide, which must not keep it open.
  for (let el: Element | null = target; el && !el.closest("[data-sidebar='sidebar']"); el = el.parentElement) {
    const { overflowX, touchAction } = getComputedStyle(el);
    if (touchAction === "none") return true;
    if (el.scrollWidth > el.clientWidth && (overflowX === "auto" || overflowX === "scroll")) return true;
  }
  return false;
};

/** Calls `setOpen` when a finger swipes across the page: right opens the drawer, left closes it. */
export const listenForDrawerSwipe = (setOpen: (open: boolean) => void): (() => void) => {
  let start: { x: number; y: number; at: number; target: Element } | null = null;
  const onStart = (event: TouchEvent) => {
    const { target } = event;
    const [touch] = event.touches;
    start =
      event.touches.length === 1 && target instanceof Element && !usesSwipe(target)
        ? { x: touch.clientX, y: touch.clientY, at: event.timeStamp, target }
        : null;
  };
  const onEnd = (event: TouchEvent) => {
    if (!start) return;
    const { x, y, at, target } = start;
    start = null;
    const [touch] = event.changedTouches;
    const dx = touch.clientX - x;
    const isSwipe =
      Math.abs(dx) >= MIN_DISTANCE && Math.abs(dx) > 2 * Math.abs(touch.clientY - y) && event.timeStamp - at <= MAX_MS;
    if (!isSwipe || (dx > 0 && target.closest("[role='dialog']"))) return;
    setOpen(dx > 0);
  };
  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchend", onEnd, { passive: true });
  return () => {
    document.removeEventListener("touchstart", onStart);
    document.removeEventListener("touchend", onEnd);
  };
};
