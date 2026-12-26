// A full-screen editor covers the note's frame. It names the note it edits on its overlay and can leave a
// slot in its top bar. Presence listens for the event and fills the slot, so the editor needs no collab code.

export const EDITING_OVERLAY_ATTR = "data-editing-overlay";
export const EDITING_SLOT_ATTR = "data-editing-slot";
export const EDITING_CHANGE_EVENT = "tiddly:editing-change";

/** Call after an overlay or its slot appears, changes or goes. */
export const announceEditing = (target: EventTarget | null): void => {
  target?.dispatchEvent(new Event(EDITING_CHANGE_EVENT, { bubbles: true }));
};
