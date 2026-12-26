import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDrawingSession } from "./drawing-session";
import { parseScene } from "./excalidraw-core";

const scene = (...ids: string[]) => ({
  elements: ids.map((id) => ({ id, type: "rectangle" })),
  appState: {},
  files: {},
});
const ids = (text: string) => parseScene(text).elements.map((el) => el.id);

describe("createDrawingSession", () => {
  const oldDrawing = JSON.stringify({ elements: [{ id: "a", type: "rectangle" }] });
  const loaded = {
    elements: [{ id: "a", type: "rectangle", version: 2, versionNonce: 7, updated: 1, boundElements: [] }],
    appState: { viewBackgroundColor: "#ffffff" },
    files: {},
  };
  let stored = oldDrawing;
  const write = vi.fn((text: string) => {
    stored = text;
  });
  const makeAfterFirstInput = () => {
    const session = createDrawingSession({ read: () => stored, write });
    session.change(loaded);
    session.touch();
    return session;
  };

  beforeEach(() => {
    stored = oldDrawing;
    write.mockClear();
  });

  it("writes nothing until it is told to save", () => {
    vi.useFakeTimers();
    makeAfterFirstInput().change(scene("a", "b"));
    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();
    expect(write).not.toHaveBeenCalled();
  });

  it("save writes a changed drawing once", () => {
    const session = makeAfterFirstInput();
    session.change(scene("a", "b"));
    session.save();
    session.save();
    expect(write).toHaveBeenCalledTimes(1);
    expect(ids(stored)).toEqual(["a", "b"]);
  });

  it("does not count how the editor loads an old drawing, or scroll, zoom and selection", () => {
    const session = makeAfterFirstInput();
    session.change({ ...loaded, appState: { ...loaded.appState, zoom: { value: 3 }, scrollX: 40 } });
    expect(session.changed()).toBe(false);
    session.save();
    expect(write).not.toHaveBeenCalled();
  });

  it("takes the scene at the first input as the start, so later load fix-ups do not count", () => {
    const session = createDrawingSession({ read: () => stored, write });
    session.touch();
    session.change(scene("a"));
    session.change({ ...scene("a"), elements: [{ id: "a", type: "rectangle", width: 12 }] });
    session.touch();
    expect(session.changed()).toBe(false);
  });

  it("is unchanged after every edit is undone, although the element versions moved on", () => {
    const session = makeAfterFirstInput();
    session.change(scene("a", "b"));
    expect(session.changed()).toBe(true);
    session.change({
      ...loaded,
      elements: [
        { ...loaded.elements[0], version: 9, versionNonce: 1, updated: 5, boundElements: null },
        { id: "b", type: "rectangle", isDeleted: true },
      ],
    });
    expect(session.changed()).toBe(false);
  });

  it("discard writes nothing more, and puts the text back after a save", () => {
    const session = makeAfterFirstInput();
    session.change(scene("a", "b"));
    session.save();
    session.discard();
    session.save();
    expect(stored).toBe(oldDrawing);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("on unload, saves a change and asks to stay", () => {
    const session = makeAfterFirstInput();
    session.change(scene("a", "b"));
    const event = new Event("beforeunload", { cancelable: true });
    session.unload(event);
    expect(event.defaultPrevented).toBe(true);
    expect(ids(stored)).toEqual(["a", "b"]);
  });
});
