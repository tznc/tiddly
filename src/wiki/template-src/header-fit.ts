/**
 * Keeps the header's right-hand group next to a centred search box. The search box gives way to
 * plugin buttons first (base.css). Then the buttons that still do not fit scroll.
 */
export const fitHeaderEnd = (end: HTMLElement): (() => void) => {
  if (typeof ResizeObserver === "undefined") return () => {};
  const children = [...end.children] as HTMLElement[];
  const fit = () => {
    const width = children.reduce((sum, child) => sum + Math.max(child.offsetWidth, child.scrollWidth) + 10, 0);
    end.parentElement?.style.setProperty("--tb-end-content", `${width}px`);
    // Only a row that is too long scrolls, because a scroll box would cut off a plugin's popup.
    for (const child of children) {
      child.toggleAttribute("data-crowded", child.matches(".tb-anchor") && child.scrollWidth > child.clientWidth);
    }
  };
  // A layout change inside the observer can start a resize loop, and TiddlyWiki shows that as an error.
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fit);
  });
  for (const child of children) observer.observe(child);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
};
