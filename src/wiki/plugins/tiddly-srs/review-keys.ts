/** True inside a note that does not hold the review. */
export function inOtherNote(element: Element): boolean {
  const note = element.closest(".tc-tiddler-frame");
  return note !== null && !note.querySelector(".tiddly-srs-manager");
}

// A click on plain text leaves the focus on the body, so the last click says where the keys belong.
let clickedAway = false;

/** Call when a press is inside the review view, its dialogs and menus included. */
export function pressedInReview() {
  clickedAway = false;
}

/** Watches for presses outside the review view while it is open. Returns the cleanup. */
export function watchPointer(): () => void {
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as Element;
    // The sidebar's button opens the review again, and its title bar is part of it.
    clickedAway =
      !target.closest('[aria-label="Review view"]') &&
      !target.closest(".tc-tiddler-frame")?.querySelector(".tiddly-srs-manager");
  };
  pressedInReview();
  document.addEventListener("pointerdown", onPointerDown, true);
  return () => document.removeEventListener("pointerdown", onPointerDown, true);
}

/**
 * False when a key press belongs to something else: a text field, a dialog, a focused button or link
 * (Space), a note other than the one that holds the review, or the page body after a click outside it.
 */
export function isReviewKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false;
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return false;
  const { target } = event;
  if (!(target instanceof HTMLElement)) return true;
  if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return false;
  if (event.key === " " && target.closest('button, a[href], summary, [role="button"]')) return false;
  if (target === document.body) return !clickedAway;
  return !inOtherNote(target);
}
