/** True inside a note that does not hold the review. */
export function inOtherNote(element: Element): boolean {
  const note = element.closest(".tc-tiddler-frame");
  return note !== null && !note.querySelector(".tiddly-srs-manager");
}

/**
 * False when a key press belongs to something else: a text field, a dialog, a focused button or link
 * (Space), or a note other than the one that holds the review.
 */
export function isReviewKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false;
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return false;
  const { target } = event;
  if (!(target instanceof HTMLElement)) return true;
  if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return false;
  if (event.key === " " && target.closest('button, a[href], summary, [role="button"]')) return false;
  return !inOtherNote(target);
}
