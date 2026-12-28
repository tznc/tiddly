import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { type RefObject, useEffect } from "react";
import { Button } from "../components/ui/button";

/** Where Excalidraw draws what it closes on Escape, outside its app state. */
const OPEN_LAYERS = ".excalidraw-modal-container, .excalidraw-eye-dropper-backdrop, .context-menu";
const TYPING =
  "textarea, [contenteditable=true], [contenteditable=plaintext-only], input:not([type=radio], [type=checkbox])";

/**
 * `excalidraw` leaves the key to Excalidraw; `close` means nothing in the editor wants it.
 * Anything else is the app state that drops what Excalidraw 0.18 keeps on Escape.
 */
const escapeAction = (state: AppState, target: Element, doc: Document): "excalidraw" | "close" | Partial<AppState> => {
  const busy = [
    state.openDialog,
    state.contextMenu,
    state.editingTextElement,
    state.editingLinearElement,
    state.croppingElementId,
    state.newElement,
    state.multiElement,
  ].some(Boolean);
  // `.picker` is the arrowhead picker: it is not in the app state, and closes itself.
  if (busy || target.matches(TYPING) || target.closest(".picker") || doc.querySelector(OPEN_LAYERS))
    return "excalidraw";
  // In the narrow layout Excalidraw ignores Escape for its colour popups, main menu and shape menu.
  if (state.openPopup) return { openPopup: null };
  if (state.openMenu) return { openMenu: null };
  if (doc.querySelector(".dropdown-menu")) return "excalidraw";
  if (state.activeTool.type !== "selection" || Object.keys(state.selectedElementIds).length > 0)
    return { selectedElementIds: {}, selectedGroupIds: {}, editingGroupId: null, selectedLinearElement: null };
  if (state.openSidebar) return { openSidebar: null };
  return state.stats.open ? { stats: { ...state.stats, open: false } } : "close";
};

/** The editor's Close button and its Escape key. */
export const useCloseButton = ({
  api,
  onClose,
}: {
  api: RefObject<ExcalidrawImperativeAPI | null>;
  onClose(): void;
}) => {
  // On the document, because Excalidraw draws its dialogs outside the editor and focus can be on the body.
  // Capture, to see what Escape is for before Excalidraw acts on it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || !api.current) return;
      const action = escapeAction(api.current.getAppState(), event.target as Element, document);
      if (action === "excalidraw") return;
      event.preventDefault();
      event.stopPropagation();
      if (action === "close") {
        if (!event.repeat) onClose();
        return;
      }
      if (action.selectedElementIds) api.current.setActiveTool({ type: "selection" });
      api.current.updateScene({ appState: action as AppState });
      // A focused control can go with what closed. Focus then falls to the body, where
      // Excalidraw's shortcuts do nothing.
      document.querySelector<HTMLElement>(".excalidraw-container")?.focus();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [api, onClose]);
  return (
    <Button className="tiddly-excalidraw-done" title="Close (Esc)" aria-keyshortcuts="Escape" onClick={onClose}>
      Close
    </Button>
  );
};
