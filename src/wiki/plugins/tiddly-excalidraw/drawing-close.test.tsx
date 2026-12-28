import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCloseButton } from "./drawing-close";

let state: Record<string, unknown> = {};
const api = { getAppState: () => state, setActiveTool: vi.fn(), updateScene: vi.fn() };

const idle = { activeTool: { type: "selection" }, selectedElementIds: {}, openSidebar: null, stats: { open: false } };
const onClose = vi.fn();
const Close = () => useCloseButton({ api: { current: api as unknown as ExcalidrawImperativeAPI }, onClose });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const press = async (init: KeyboardEventInit, target: Element = document.body) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => void target.dispatchEvent(event));
  return event;
};
const escape = (target?: Element) => press({ key: "Escape" }, target);

describe("useCloseButton", () => {
  let root: Root;
  const button = () => document.querySelector("button")!;

  beforeEach(() => {
    vi.clearAllMocks();
    state = { ...idle };
    root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => root.render(<Close />));
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
  });

  it("is one Close button that names its shortcut and closes", async () => {
    expect(document.querySelectorAll("button")).toHaveLength(1);
    expect(button().textContent).toBe("Close");
    expect(button().title).toBe("Close (Esc)");
    expect(button().getAttribute("aria-keyshortcuts")).toBe("Escape");
    await act(async () => button().click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape, but not on a held key or other keys", async () => {
    await press({ key: "Escape", repeat: true });
    await press({ key: "Enter", ctrlKey: true });
    await press({ key: "Enter", metaKey: true });
    expect(onClose).not.toHaveBeenCalled();
    const event = await escape();
    expect(event.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    "openDialog",
    "contextMenu",
    "editingTextElement",
    "editingLinearElement",
    "croppingElementId",
    "newElement",
    "multiElement",
  ])("leaves Escape to Excalidraw while %s is set", async (key) => {
    state = { ...idle, [key]: {} };
    const event = await escape();
    expect(event.defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(["true", "plaintext-only"])("leaves Escape to a contenteditable=%s field", async (kind) => {
    const field = document.body.appendChild(document.createElement("div"));
    field.setAttribute("contenteditable", kind);
    const event = await escape(field);
    expect(event.defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  const addCanvas = () => {
    const canvas = document.body.appendChild(document.createElement("div"));
    canvas.className = "excalidraw-container";
    canvas.tabIndex = 0;
    return canvas;
  };

  it.each(["canvas", "shape"])(
    "closes the %s menu itself, which Excalidraw does not do when narrow",
    async (openMenu) => {
      const canvas = addCanvas();
      document.body.appendChild(document.createElement("div")).className = "dropdown-menu";
      state = { ...idle, openMenu };
      const event = await escape();
      expect(event.defaultPrevented).toBe(true);
      expect(api.updateScene).toHaveBeenCalledWith({ appState: { openMenu: null } });
      expect(document.activeElement).toBe(canvas);
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it("closes a colour popup itself before the menu below it, which Excalidraw does not do when narrow", async () => {
    const canvas = addCanvas();
    state = { ...idle, openMenu: "canvas", openPopup: "canvasBackground" };
    await escape();
    expect(api.updateScene).toHaveBeenCalledTimes(1);
    expect(api.updateScene).toHaveBeenCalledWith({ appState: { openPopup: null } });
    expect(document.activeElement).toBe(canvas);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves Escape to the arrowhead picker, which is not in the app state", async () => {
    const picker = document.body.appendChild(document.createElement("div"));
    picker.className = "picker";
    state = { ...idle, activeTool: { type: "arrow" } };
    const event = await escape(picker.appendChild(document.createElement("button")));
    expect(event.defaultPrevented).toBe(false);
    expect(api.setActiveTool).not.toHaveBeenCalled();
  });

  it("keeps the focus in the editor when a deselect removes the focused control", async () => {
    const canvas = addCanvas();
    const control = canvas.appendChild(document.createElement("input"));
    control.type = "radio";
    control.focus();
    state = { ...idle, selectedElementIds: { a: true } };
    await escape(control);
    expect(document.activeElement).toBe(canvas);
  });

  it("closes the stats panel before the editor", async () => {
    state = { ...idle, stats: { open: true, panels: 3 } };
    await escape();
    expect(api.updateScene).toHaveBeenLastCalledWith({ appState: { stats: { open: false, panels: 3 } } });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves Escape to a text field, and to a dialog or menu drawn outside the app state", async () => {
    await escape(document.body.appendChild(document.createElement("input")));
    document.body.appendChild(document.createElement("div")).className = "excalidraw-modal-container";
    await escape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("first drops a selection or a tool, then closes the library, then the editor", async () => {
    const canvas = addCanvas();
    state = { ...idle, activeTool: { type: "rectangle" }, openSidebar: { name: "default" } };
    await escape();
    expect(api.setActiveTool).toHaveBeenCalledWith({ type: "selection" });
    expect(api.updateScene).toHaveBeenLastCalledWith({
      appState: expect.objectContaining({ selectedElementIds: {} }),
    });
    state = { ...idle, openSidebar: { name: "default" } };
    await escape();
    expect(api.updateScene).toHaveBeenLastCalledWith({ appState: { openSidebar: null } });
    expect(document.activeElement).toBe(canvas);
    expect(onClose).not.toHaveBeenCalled();
    state = { ...idle };
    await escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
