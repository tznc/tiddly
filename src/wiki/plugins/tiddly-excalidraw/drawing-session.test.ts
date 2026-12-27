import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDrawingSession } from "./drawing-session";
import { EXCALIDRAW_TYPE, parseScene, serializeScene } from "./excalidraw-core";

const scene = (...ids: string[]) => ({
  elements: ids.map((id) => ({ id, type: "rectangle" })),
  appState: {},
  files: {},
});
const drawing = (...ids: string[]) => serializeScene(scene(...ids));

describe("createDrawingSession", () => {
  let wiki: Map<string, Record<string, unknown>>;
  const write = vi.fn((fields: Record<string, unknown>) => void wiki.set(String(fields.title), fields));
  const load = vi.fn();
  const onCopy = vi.fn();
  const put = (title: string, text: string, fields = {}) =>
    wiki.set(title, { title, type: EXCALIDRAW_TYPE, text, ...fields });
  const ids = (title: string) => parseScene(String(wiki.get(title)?.text)).elements.map((el) => el.id);
  const openLoaded = () => {
    const session = createDrawingSession({
      title: "Plan",
      read: (title) => wiki.get(title),
      write,
      load,
      onCopy,
      delayMs: 500,
    });
    session.change(parseScene(String(wiki.get("Plan")?.text)));
    return session;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    wiki = new Map();
    put("Plan", drawing("a"), { tags: "house" });
  });
  afterEach(() => vi.useRealTimers());

  it("saves once, after the editor stops changing for the debounce delay", () => {
    const session = openLoaded();
    session.change(scene("a", "b"));
    vi.advanceTimersByTime(300);
    session.change(scene("a", "b", "c"));
    vi.advanceTimersByTime(499);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(ids("Plan")).toEqual(["a", "b", "c"]);
  });

  it("takes the editor's first scene as the baseline, however the file was written", () => {
    put("Plan", '{"type":"excalidraw","elements":[{"id":"a","type":"rectangle"}],"other":1}');
    const session = openLoaded();
    session.change({ ...parseScene(String(wiki.get("Plan")?.text)), appState: { zoom: { value: 3 } } });
    session.flush();
    expect(write).not.toHaveBeenCalled();
  });

  it("keeps the keys it does not know when it writes", () => {
    put("Plan", JSON.stringify({ elements: [], appState: { gridStep: 10 }, other: "kept" }));
    const session = openLoaded();
    session.change(scene("b"));
    session.flush();
    expect(JSON.parse(String(wiki.get("Plan")?.text))).toMatchObject({ other: "kept", appState: { gridStep: 10 } });
  });

  it("writes when turning the grid on is the only change", () => {
    const session = openLoaded();
    session.change({ ...scene("a"), appState: { gridModeEnabled: true } });
    session.flush();
    expect(parseScene(String(wiki.get("Plan")?.text)).appState).toEqual({ gridModeEnabled: true });
  });

  it("flush writes a pending change at once and cancels the timer", () => {
    const session = openLoaded();
    session.change(scene("a", "b"));
    session.flush();
    expect(write).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("flush with nothing pending writes nothing", () => {
    openLoaded().flush();
    expect(write).not.toHaveBeenCalled();
  });

  it("loads a version changed elsewhere, and does not write over it", () => {
    const session = openLoaded();
    session.change(scene("a", "b"));
    session.flush();
    put("Plan", drawing("a", "theirs"));
    session.sync();
    expect(load).toHaveBeenCalledWith(drawing("a", "theirs"));
    session.change(scene("a", "theirs"));
    session.change({ ...scene("a", "theirs"), appState: { scrollX: 4 } });
    session.flush();
    expect(ids("Plan")).toEqual(["a", "theirs"]);
    expect(write).toHaveBeenCalledTimes(1);
    expect(onCopy).not.toHaveBeenCalled();
  });

  it("saves an unsaved drawing as a copy, also when the close comes before the change event", () => {
    put("Plan (your copy)", drawing("older copy"));
    const session = openLoaded();
    session.change(scene("a", "mine"));
    put("Plan", drawing("a", "theirs"));
    session.flush();
    expect(ids("Plan")).toEqual(["a", "theirs"]);
    expect(ids("Plan (your copy 2)")).toEqual(["a", "mine"]);
    expect(wiki.get("Plan (your copy 2)")).toMatchObject({ type: EXCALIDRAW_TYPE, tags: "house" });
    expect(onCopy).toHaveBeenCalledWith("Plan", "Plan (your copy 2)");
    session.change(scene("a", "mine", "more"));
    session.flush();
    expect(ids("Plan (your copy 2)")).toEqual(["a", "mine", "more"]);
    expect(load).not.toHaveBeenCalled();
  });

  const typingIn = (...ids: string[]) => ({ ...scene(...ids), appState: { editingTextElement: { id: "a" } } });

  it.each([
    ["text box", { editingTextElement: { id: "a" } }],
    ["link field", { showHyperlinkPopup: "editor" }],
  ])("does not reload under an open %s, and loads once it closes", (_, appState) => {
    const session = openLoaded();
    session.change({ ...scene("a"), appState });
    put("Plan", drawing("a", "theirs"));
    session.sync();
    vi.runAllTimers();
    expect(load).not.toHaveBeenCalled();
    session.change(scene("a"));
    vi.runAllTimers();
    expect(load).toHaveBeenCalledWith(drawing("a", "theirs"));
    expect(write).not.toHaveBeenCalled();
  });

  it("copies what is typed in a text box that was open when the drawing changed elsewhere", () => {
    const session = openLoaded();
    session.change(typingIn("a"));
    put("Plan", drawing("a", "theirs"));
    session.sync();
    session.change(typingIn("a", "mine"));
    session.flush();
    expect(ids("Plan")).toEqual(["a", "theirs"]);
    expect(ids("Plan (your copy)")).toEqual(["a", "mine"]);
    expect(load).not.toHaveBeenCalled();
  });

  it.each(["<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> theirs\n", '{"elements":[{"id":"a"'])(
    "never loads or writes over unreadable text, and copies what is unsaved: %s",
    (broken) => {
      const session = openLoaded();
      put("Plan", broken);
      session.sync();
      expect(load).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      session.change(scene("a", "mine"));
      session.flush();
      expect(wiki.get("Plan")?.text).toBe(broken);
      expect(ids("Plan (your copy)")).toEqual(["a", "mine"]);
    },
  );

  it.each(["", "\n"])(
    "keeps the scene when the file is cut to nothing, and the next change writes it back: %j",
    (cut) => {
      const session = openLoaded();
      put("Plan", cut, { tags: "house" });
      session.sync();
      session.change({ ...scene("a"), appState: { scrollX: 4 } });
      session.flush();
      expect(load).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      session.change(scene("a", "b"));
      session.flush();
      expect(ids("Plan")).toEqual(["a", "b"]);
      expect(wiki.get("Plan")).toMatchObject({ tags: "house" });
      expect(onCopy).not.toHaveBeenCalled();
    },
  );

  const box = (extra = {}) => ({ id: "a", type: "rectangle", version: 1, versionNonce: 1, updated: 1, ...extra });
  const touched = (boundElements: unknown) => box({ boundElements, version: 3, versionNonce: 9, updated: 9 });
  const emptyText = { id: "t", type: "text", text: "", containerId: "a" };
  const openedUntypedTextBox = {
    elements: [touched([{ type: "text", id: "t" }]), emptyText],
    appState: { editingTextElement: emptyText },
    files: {},
  };
  const closedUntypedTextBox = { elements: [touched([]), { ...emptyText, isDeleted: true }], appState: {}, files: {} };

  it("makes no copy for a text box that was opened and not typed in", () => {
    put("Plan", serializeScene({ elements: [box({ boundElements: null })], appState: {}, files: {} }));
    const session = openLoaded();
    session.change(openedUntypedTextBox);
    put("Plan", drawing("theirs"));
    session.sync();
    session.change(closedUntypedTextBox);
    session.flush();
    expect(write).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledWith(drawing("theirs"));
  });

  it("writes the bookkeeping of an element with the next real change", () => {
    put("Plan", serializeScene({ elements: [box({ boundElements: null })], appState: {}, files: {} }));
    const session = openLoaded();
    session.change({ ...closedUntypedTextBox, elements: [touched([]), { id: "b", type: "rectangle" }] });
    session.flush();
    expect(parseScene(String(wiki.get("Plan")?.text)).elements[0]).toEqual(touched([]));
  });

  it("brings a deleted drawing back whole, and only after a new stroke", () => {
    const session = openLoaded();
    wiki.delete("Plan");
    session.sync({ Plan: { deleted: true } });
    session.change({ ...scene("a"), appState: { scrollX: 4 } });
    session.flush();
    expect(wiki.has("Plan")).toBe(false);
    session.change(scene("a", "b"));
    session.flush();
    expect(wiki.get("Plan")).toMatchObject({ type: EXCALIDRAW_TYPE, tags: "house" });
    expect(ids("Plan")).toEqual(["a", "b"]);
  });

  it("follows a rename", () => {
    const session = openLoaded();
    put("Attic", drawing("a"));
    wiki.delete("Plan");
    session.sync({ Attic: {}, Plan: { deleted: true } });
    session.change(scene("a", "b"));
    session.flush();
    expect(ids("Attic")).toEqual(["a", "b"]);
    expect(wiki.has("Plan")).toBe(false);
    expect(session.title()).toBe("Attic");
  });

  it("leaves a title alone that now holds something else", () => {
    const session = openLoaded();
    wiki.set("Plan", { title: "Plan", text: "A note" });
    session.sync();
    session.change(scene("a", "b"));
    session.flush();
    expect(wiki.get("Plan")?.text).toBe("A note");
    expect(ids("Plan (your copy)")).toEqual(["a", "b"]);
  });
});
