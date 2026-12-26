import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDrawingActions } from "./drawing-actions";

let state: Record<string, unknown> = {};
const api = { getAppState: () => state, setActiveTool: vi.fn(), updateScene: vi.fn() };

const idle = { activeTool: { type: "selection" }, selectedElementIds: {}, openSidebar: null };
const props = {
  onInteract: vi.fn(),
  onSave: vi.fn(),
  onCancel: vi.fn(() => Promise.resolve()),
};
const Actions = () => useDrawingActions({ ...props, api: { current: api as unknown as ExcalidrawImperativeAPI } });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const press = async (init: KeyboardEventInit, target: Element = document.body) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => {
    target.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve));
  });
  return event;
};
const escape = (target?: Element) => press({ key: "Escape" }, target);

describe("useDrawingActions", () => {
  let root: Root;
  const button = (name: string) =>
    [...document.querySelectorAll("button")].find((element) => element.textContent === name)!;

  const render = (platform = "Linux x86_64") => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    act(() => root.render(<Actions />));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    state = { ...idle };
    root = createRoot(document.body.appendChild(document.createElement("div")));
    render();
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
  });

  it("puts Cancel left of Save, and names their shortcuts", () => {
    expect([...document.querySelectorAll("button")].map((element) => element.textContent)).toEqual(["Cancel", "Save"]);
    expect(button("Cancel").title).toBe("Cancel (Esc)");
    expect(button("Cancel").getAttribute("aria-keyshortcuts")).toBe("Escape");
    expect(button("Save").title).toBe("Save (Ctrl+Enter)");
    expect(button("Save").getAttribute("aria-keyshortcuts")).toBe("Control+Enter");
  });

  it.each([
    ["Linux x86_64", "ctrlKey", "metaKey"],
    ["MacIntel", "metaKey", "ctrlKey"],
  ])("on %s saves on the button and Enter with %s only", async (platform, mine, other) => {
    act(() => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement("div")));
    render(platform);
    await act(async () => button("Save").click());
    await press({ key: "Enter", [mine]: true });
    await press({ key: "Enter", [other]: true });
    await press({ key: "Enter" });
    expect(props.onSave).toHaveBeenCalledTimes(2);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("saves only after the text being typed has handled Cmd+Enter", async () => {
    const text = document.body.appendChild(document.createElement("textarea"));
    let submitted = false;
    text.addEventListener("keydown", () => {
      expect(props.onSave).not.toHaveBeenCalled();
      submitted = true;
    });
    await press({ key: "Enter", ctrlKey: true }, text);
    expect(submitted).toBe(true);
    expect(props.onSave).toHaveBeenCalledTimes(1);
  });

  it.each([
    "openMenu",
    "openPopup",
    "openDialog",
    "contextMenu",
    "editingTextElement",
    "editingLinearElement",
    "newElement",
    "multiElement",
  ])("leaves Escape to Excalidraw while %s is set", async (key) => {
    state = { ...idle, [key]: {} };
    const event = await escape();
    expect(event.defaultPrevented).toBe(false);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("leaves Escape to a text field, and to a dialog or menu drawn outside the app state", async () => {
    await escape(document.body.appendChild(document.createElement("input")));
    document.body.appendChild(document.createElement("div")).className = "excalidraw-modal-container";
    await escape();
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("first drops a selection or a tool, then closes the library, then cancels", async () => {
    const canvas = document.body.appendChild(document.createElement("div"));
    canvas.className = "excalidraw-container";
    canvas.tabIndex = 0;
    state = { ...idle, selectedElementIds: { a: true }, openSidebar: { name: "default" } };
    await escape();
    expect(api.setActiveTool).toHaveBeenCalledWith({ type: "selection" });
    expect(api.updateScene).toHaveBeenLastCalledWith({
      appState: expect.objectContaining({ selectedElementIds: {} }),
    });
    state = { ...idle, openSidebar: { name: "default" } };
    await escape();
    expect(api.updateScene).toHaveBeenLastCalledWith({ appState: { openSidebar: null } });
    expect(document.activeElement).toBe(canvas);
    expect(props.onCancel).not.toHaveBeenCalled();
    state = { ...idle };
    await escape();
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("cancels on the button and Escape, and ignores its keys while Cancel is still asking", async () => {
    let answer = () => {};
    props.onCancel.mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)));
    await act(async () => button("Cancel").click());
    await escape();
    await press({ key: "Enter", ctrlKey: true });
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onSave).not.toHaveBeenCalled();
    await act(async () => answer());
    await escape();
    expect(props.onCancel).toHaveBeenCalledTimes(2);
  });

  it("reports each input before it acts on it", async () => {
    await press({ key: "a" });
    await act(async () => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(props.onInteract).toHaveBeenCalledTimes(2);
  });
});
