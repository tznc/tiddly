import { announceEditing, EDITING_SLOT_ATTR } from "../lib/editing-overlay";

// Under Close and out of the row's flow, so a long notice neither stretches the buttons nor pushes the tools away.
// On a phone it clears the buttons at the right edge.

/** Where Collaboration says who else edits this drawing. Empty without it. */
export const EditingSlot = () => (
  <div
    ref={announceEditing}
    {...{ [EDITING_SLOT_ATTR]: "" }}
    className="absolute top-full right-0 mt-2 w-56 empty:hidden [&>p]:mb-0 [.excalidraw--mobile_&]:right-10"
  />
);
