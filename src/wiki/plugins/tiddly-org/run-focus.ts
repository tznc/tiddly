const RUN = "button.tiddly-babel-run";
const DIALOG = "[data-babel-dialog]";

/**
 * A run takes the keyboard focus from its Run button: the button is disabled, a dialog opens,
 * or the results redraw the note. Call this while the button has the focus; it gives the focus
 * back until shortly after the returned function says the run is over, or the user moves on.
 */
export const holdRunFocus = (opener: Element | null): (() => void) => {
  if (!(opener instanceof HTMLButtonElement) || !opener.matches(RUN)) return () => {};
  const frameOf = (element: Element) =>
    element.closest(".tc-tiddler-frame")?.getAttribute("data-tiddler-title") ?? null;
  const buttons = () => {
    const all = [...document.querySelectorAll<HTMLButtonElement>(RUN)];
    return all.filter((button) => frameOf(button) === frame);
  };
  const frame = frameOf(opener);
  const nth = buttons().indexOf(opener);
  const current = () => (opener.isConnected ? opener : buttons()[nth]);

  const leave = (event: Event) => {
    const target = event.target as Element;
    if (target !== current() && !target.closest?.(DIALOG)) stop();
  };
  let ticksLeft = Infinity;
  const timer = setInterval(() => {
    if (document.querySelector(DIALOG)) return;
    const button = current();
    if (document.activeElement === document.body && button && !button.disabled) button.focus({ preventScroll: true });
    // The note is redrawn a moment after the results are written.
    if (--ticksLeft <= 0) stop();
  }, 50);
  const stop = () => {
    clearInterval(timer);
    document.removeEventListener("focusin", leave, true);
    document.removeEventListener("pointerdown", leave, true);
  };
  document.addEventListener("focusin", leave, true);
  document.addEventListener("pointerdown", leave, true);
  return () => {
    ticksLeft = 10;
  };
};
