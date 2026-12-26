import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { Save } from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import { Button } from "../components/ui/button";

/** Where Excalidraw draws what Escape closes, outside its app state. */
const OPEN_LAYERS = ".excalidraw-modal-container, .excalidraw-eye-dropper-backdrop, .dropdown-menu, .context-menu";
const TYPING = "textarea, [contenteditable=true], input:not([type=radio], [type=checkbox])";

/** The part of Excalidraw's app state that says whether Escape has work to do. */
interface EscapeState {
  openMenu: unknown;
  openPopup: unknown;
  openDialog: unknown;
  contextMenu: unknown;
  editingTextElement: unknown;
  editingLinearElement: unknown;
  croppingElementId: unknown;
  newElement: unknown;
  multiElement: unknown;
  activeTool: { type: string };
  selectedElementIds: object;
  openSidebar: unknown;
}

/** `excalidraw` leaves the key to Excalidraw; `cancel` means nothing in the editor wants it. */
const escapeAction = (
  state: EscapeState,
  target: Element,
  doc: Document,
): "excalidraw" | "deselect" | "close-sidebar" | "cancel" => {
  const busy = [
    state.openMenu,
    state.openPopup,
    state.openDialog,
    state.contextMenu,
    state.editingTextElement,
    state.editingLinearElement,
    state.croppingElementId,
    state.newElement,
    state.multiElement,
  ].some(Boolean);
  if (busy || target.matches(TYPING) || doc.querySelector(OPEN_LAYERS)) return "excalidraw";
  if (state.activeTool.type !== "selection" || Object.keys(state.selectedElementIds).length > 0) return "deselect";
  return state.openSidebar ? "close-sidebar" : "cancel";
};

export interface DrawingActions {
  /** Called before each input, ahead of what it changes. */
  onInteract(): void;
  onSave(): void;
  /** Settles when the editor has closed, or when the user keeps it open. */
  onCancel(): Promise<void>;
}

/** The editor's Cancel and Save buttons, and their Escape and Cmd+Enter keys. */
export const useDrawingActions = ({
  api,
  onInteract,
  onSave,
  onCancel,
}: DrawingActions & { api: RefObject<ExcalidrawImperativeAPI | null> }) => {
  const asking = useRef(false);
  // The one modifier Excalidraw takes for this system. With the other, text being typed is never submitted.
  const mac = /Mac|iP(hone|ad|od)/.test(navigator.platform);
  const cancel = () => {
    asking.current = true;
    void onCancel().finally(() => {
      asking.current = false;
    });
  };
  // On the document, because Excalidraw draws its dialogs outside the editor and focus can be on the body.
  // Capture, to see what Escape is for before Excalidraw acts on it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (asking.current || event.isComposing) return;
      if (event.key === "Enter" && (mac ? event.metaKey : event.ctrlKey)) {
        event.preventDefault();
        // After Excalidraw's own handler, which puts the text being typed into the scene.
        setTimeout(onSave);
        return;
      }
      if (event.key !== "Escape" || !api.current) return;
      const action = escapeAction(api.current.getAppState(), event.target as Element, document);
      if (action === "excalidraw") return;
      event.preventDefault();
      event.stopPropagation();
      // Excalidraw 0.18 keeps the selection and the library panel on Escape, so clear them here.
      if (action === "deselect") {
        api.current.setActiveTool({ type: "selection" });
        api.current.updateScene({
          appState: { selectedElementIds: {}, selectedGroupIds: {}, editingGroupId: null, selectedLinearElement: null },
        });
      } else if (action === "close-sidebar") api.current.updateScene({ appState: { openSidebar: null } });
      else if (!event.repeat) cancel();
    };
    const inputs = ["keydown", "pointerdown", "click", "paste", "drop"];
    for (const type of inputs) document.addEventListener(type, onInteract, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      for (const type of inputs) document.removeEventListener(type, onInteract, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
    // Once: the props never change, and a later listener would run after the confirm dialog's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    // A phone has no room beside the toolbar, so the buttons go under it.
    <div className="flex gap-2 max-[500px]:fixed max-[500px]:top-17 max-[500px]:left-2">
      <Button title="Cancel (Esc)" aria-keyshortcuts="Escape" onClick={cancel}>
        Cancel
      </Button>
      {/* Excalidraw's button:focus-visible style beats the ring without `!`, and the offset keeps it off the fill. */}
      <Button
        className="tiddly-excalidraw-done border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground focus-visible:ring-2! focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        title={mac ? "Save (Cmd+Enter)" : "Save (Ctrl+Enter)"}
        aria-keyshortcuts={mac ? "Meta+Enter" : "Control+Enter"}
        onClick={onSave}
      >
        <Save aria-hidden="true" />
        Save
      </Button>
    </div>
  );
};
