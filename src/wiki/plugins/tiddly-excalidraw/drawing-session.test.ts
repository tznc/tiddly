import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDrawingSession } from "./drawing-session";
import { parseScene, serializeScene } from "./excalidraw-core";

const scene = (...ids: string[]) => ({
  elements: ids.map((id) => ({ id, type: "rectangle" })),
  appState: {},
  files: {},
});

describe("createDrawingSession", () => {
  let stored = "";
  const write = vi.fn((text: string) => {
    stored = text;
  });
  const make = () => createDrawingSession({ read: () => stored, write, delayMs: 500 });

  beforeEach(() => {
    vi.useFakeTimers();
    stored = serializeScene(scene("a"));
    write.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("saves once, after the editor stops changing for the debounce delay", () => {
    const session = make();
    session.change(scene("a", "b"));
    vi.advanceTimersByTime(300);
    session.change(scene("a", "b", "c"));
    vi.advanceTimersByTime(499);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(parseScene(stored).elements.map((el) => el.id)).toEqual(["a", "b", "c"]);
  });

  it("does not save when only session state changed (scroll, zoom, selection)", () => {
    const session = make();
    session.change({ ...scene("a"), appState: { zoom: { value: 3 }, scrollX: 40 } });
    vi.runAllTimers();
    expect(write).not.toHaveBeenCalled();
  });

  it("flush writes a pending change at once and cancels the timer", () => {
    const session = make();
    session.change(scene("a", "b"));
    session.flush();
    expect(write).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("flush with nothing pending writes nothing", () => {
    make().flush();
    expect(write).not.toHaveBeenCalled();
  });
});
