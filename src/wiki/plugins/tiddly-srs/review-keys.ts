/** True inside a note that does not hold the review. */
export function inOtherNote(element: Element): boolean {
  const note = element.closest(".tc-tiddler-frame");
  return note !== null && !note.querySelector(".tiddly-srs-manager");
}

// A click on plain text leaves the focus on the body, so the last press says where the keys belong.
let pressedOtherNote = false;

/** Watches presses while the review is open. Returns the cleanup. */
export function watchPresses(): () => void {
  const onPress = (event: PointerEvent) => {
    pressedOtherNote = inOtherNote(event.target as Element);
  };
  pressedOtherNote = false;
  document.addEventListener("pointerdown", onPress, true);
  return () => document.removeEventListener("pointerdown", onPress, true);
}

/**
 * False when a key press belongs to something else: a text field, a dialog, a focused button or link
 * (Space), a note other than the one that holds the review, or the page body after a press in
 * such a note.
 */
export function isReviewKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false;
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return false;
  const { target } = event;
  if (!(target instanceof HTMLElement)) return true;
  if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return false;
  if (event.key === " " && target.closest('button, a[href], summary, [role="button"]')) return false;
  if (target === document.body) return !pressedOtherNote;
  return !inOtherNote(target);
}
