import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addCanvasLink, CANVAS_TAG, removeCanvasLink } from "./canvas-core";
import { CanvasSurface } from "./canvas-surface";
import { dropOn, FakeTiddler, installFakeWiki } from "./test-wiki";

const seed = (layout: Record<string, string>, notes: Record<string, string>) => {
  const store = installFakeWiki();
  store.set(
    "Map",
    new FakeTiddler({ title: "Map", tags: CANVAS_TAG, type: "application/json", text: JSON.stringify(layout) }),
  );
  for (const [title, text] of Object.entries(notes)) store.set(title, new FakeTiddler({ title, text }));
  return store;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Press = "pointerdown" | "pointermove" | "pointerup" | "pointercancel";
const press = (type: Press, target: Element, pointerId: number, clientX = 0, clientY = 0, button = 0) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button });
  Object.defineProperties(event, { pointerId: { value: pointerId }, isPrimary: { value: pointerId === 1 } });
  return fireEvent(target, event);
};
const world = () => screen.getByTestId("canvas-world").style.transform;

describe("CanvasSurface", () => {
  it("renders a card per placed tiddler with its title and excerpt", () => {
    seed(
      { "Sleep spindles": "40,300", Missing: "0,0" },
      { "Sleep spindles": "12 to 15 Hz bursts in ''stage 2'' sleep." },
    );
    render(<CanvasSurface canvas="Map" />);
    const card = screen.getByRole("button", { name: /Sleep spindles/ });
    expect(card.textContent).toContain("12 to 15 Hz bursts in stage 2 sleep.");
    expect(card.style.left).toBe("40px");
    expect(card.style.top).toBe("300px");
    expect(screen.getByRole("button", { name: /Missing/ }).textContent).toContain("Missing tiddler");
  });

  it("shows a card's whole title and the first three lines of its text, whatever their height", () => {
    const title = "A title much too long for one line of a card";
    seed({ [title]: "0,0" }, { [title]: "Body" });
    render(<CanvasSurface canvas="Map" />);
    const card = screen.getByRole("button", { name: /^A title/ });
    expect([card.style.height, card.style.minHeight]).toEqual(["", "88px"]);
    expect(card.firstElementChild!.className).not.toMatch(/truncate|clamp/);
    expect(screen.getByText("Body").className).toMatch(/line-clamp-3/);
    expect(screen.getByText("Body").className).not.toMatch(/absolute|max-h/);
  });

  it("uses a grown card's real height, keeps buttons off its title, and renders once per pan", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute("aria-pressed")) return 150;
      return this.matches("[aria-pressed] > :first-child") ? 120 : 0;
    });
    seed({ A: "0,0", B: "0,140", C: "0,600" }, { A: addCanvasLink("", "Map", "C"), B: "", C: "" });
    const onRender = vi.fn();
    render(
      <Profiler id="surface" onRender={onRender}>
        <CanvasSurface canvas="Map" onRemove={vi.fn()} />
      </Profiler>,
    );
    expect(screen.getByTestId("edge A→C").getAttribute("y1")).toBe("150");
    await userEvent.click(screen.getByRole("button", { name: /^B/ }));
    expect(screen.getByRole("button", { name: "Remove B from canvas" }).style.top).toBe("294px");
    onRender.mockClear();
    fireEvent.wheel(screen.getByTestId("canvas-background"), { deltaX: 1 });
    expect(onRender).toHaveBeenCalledTimes(1);
  });

  it("zooms in and out with the zoom buttons", async () => {
    seed({ A: "0,0" }, { A: "" });
    render(<CanvasSurface canvas="Map" />);
    expect(screen.getByText("100%")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("120%")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("100%")).toBeTruthy();
  });

  it("hides the text but keeps its room when zoomed out below 40%", async () => {
    seed({ A: "0,0" }, { A: "Body text" });
    render(<CanvasSurface canvas="Map" />);
    expect(screen.getByText("Body text").className).not.toMatch(/invisible/);
    for (let i = 0; i < 6; i++) await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("Body text").className).toMatch(/invisible/);
    expect(screen.getByRole("button", { name: /^A/ })).toBeTruthy();
  });

  it("pans the world when the background is dragged", async () => {
    seed({ A: "0,0" }, { A: "" });
    render(<CanvasSurface canvas="Map" />);
    const background = screen.getByTestId("canvas-background");
    const user = userEvent.setup();
    await user.pointer([
      { keys: "[MouseLeft>]", target: background, coords: { clientX: 10, clientY: 10 } },
      { target: background, coords: { clientX: 60, clientY: 30 } },
      { keys: "[/MouseLeft]", target: background },
    ]);
    expect(screen.getByTestId("canvas-world").style.transform).toBe("translate(50px, 20px) scale(1)");
  });

  it("keeps panning outside the surface, without selecting text", () => {
    seed({}, {});
    render(<CanvasSurface canvas="Map" />);
    const background = screen.getByTestId("canvas-background");
    expect(background.className).toContain("select-none");
    press("pointerdown", background, 1);
    fireEvent.pointerLeave(background, { pointerId: 1 });
    press("pointermove", background, 1, 50, 20);
    expect(world()).toBe("translate(50px, 20px) scale(1)");
    press("pointercancel", background, 1);
    press("pointermove", background, 1, 90, 90);
    expect(world()).toBe("translate(50px, 20px) scale(1)");
  });

  it("takes focus from a focused field, so that it commits", async () => {
    seed({}, {});
    const onBlur = vi.fn();
    render(
      <>
        <input aria-label="Title" onBlur={onBlur} />
        <CanvasSurface canvas="Map" />
      </>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("textbox", { name: "Title" }));
    await user.click(screen.getByTestId("canvas-background"));
    expect(onBlur).toHaveBeenCalled();
  });

  it("does not pan or move a card with the right button", () => {
    seed({ A: "0,0" }, { A: "" });
    const onMove = vi.fn();
    render(<CanvasSurface canvas="Map" onMove={onMove} />);
    for (const target of [screen.getByTestId("canvas-background"), screen.getByRole("button", { name: /^A/ })]) {
      press("pointerdown", target, 1, 0, 0, 2);
      press("pointermove", target, 1, 50, 20);
      press("pointerup", target, 1, 50, 20);
    }
    expect(world()).toBe("translate(0px, 0px) scale(1)");
    expect(onMove).not.toHaveBeenCalled();
  });

  it("zooms about the midpoint of two fingers, then pans with the one left", () => {
    seed({}, {});
    render(<CanvasSurface canvas="Map" />);
    const background = screen.getByTestId("canvas-background");
    press("pointerdown", background, 1, 100, 100);
    press("pointerdown", background, 2, 200, 100);
    press("pointermove", background, 2, 300, 100);
    expect(world()).toBe("translate(-100px, -100px) scale(2)");
    press("pointerup", background, 2, 300, 100);
    press("pointermove", background, 1, 110, 100);
    expect(world()).toBe("translate(-90px, -100px) scale(2)");
  });

  it("zooms in proportion to a trackpad pinch and keeps it from the browser", () => {
    seed({}, {});
    render(<CanvasSurface canvas="Map" />);
    const background = screen.getByTestId("canvas-background");
    const wheel = (deltaY: number) => {
      const event = createEvent.wheel(background, { deltaY, ctrlKey: true });
      fireEvent(background, event);
      return event.defaultPrevented;
    };
    for (let i = 0; i < 10; i++) expect(wheel(-1.5)).toBe(true);
    expect(screen.getByText("116%")).toBeTruthy();
    wheel(-100);
    expect(screen.getByText("139%")).toBeTruthy();
  });

  it("selects a clicked card and opens its tiddler", async () => {
    seed({ A: "0,0", B: "300,0" }, { A: "", B: "" });
    const onOpen = vi.fn();
    render(<CanvasSurface canvas="Map" onOpen={onOpen} />);
    const card = screen.getByRole("button", { name: /^B/ });
    await userEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith("B");
    expect(card.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^A/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("centres and selects the card it is asked to locate", () => {
    seed({ A: "0,0", B: "1000,500" }, { A: "", B: "" });
    const onLocated = vi.fn();
    render(<CanvasSurface canvas="Map" locate="B" onLocated={onLocated} />);
    expect(screen.getByTestId("canvas-world").style.transform).toBe("translate(-1110px, -544px) scale(1)");
    expect(screen.getByRole("button", { name: /^B/ }).getAttribute("aria-pressed")).toBe("true");
    expect(onLocated).toHaveBeenCalled();
  });

  const drop = (data: Record<string, string>) =>
    act(() => dropOn(screen.getByTestId("canvas-background"), data, 400, 300));

  it("places a tiddler dropped from TiddlyWiki at the drop point", () => {
    seed({}, { Note: "" });
    const onPlace = vi.fn();
    render(<CanvasSurface canvas="Map" onPlace={onPlace} />);
    drop({ "text/vnd.tiddler": JSON.stringify({ title: "Note", text: "Body" }), "text/plain": "ignored" });
    expect(onPlace).toHaveBeenCalledWith("Note", { x: 290, y: 256 });
  });

  it("shows a card that is itself a canvas as a small map of its cards and links", () => {
    const store = seed({ Trips: "0,0", Empty: "300,0" }, { A: addCanvasLink("", "Trips", "B"), B: "" });
    const canvas = (title: string, text: string) =>
      store.set(title, new FakeTiddler({ title, tags: CANVAS_TAG, type: "application/json", text }));
    canvas("Trips", '{"A":"100,50","B":"500,300"}');
    canvas("Empty", "{}");
    render(<CanvasSurface canvas="Map" />);
    const map = within(screen.getByRole("button", { name: /^Trips/ })).getByRole("img", {
      name: "Canvas with 2 cards",
    });
    expect(map.getAttribute("viewBox")).toBe("100 50 620 338");
    expect([...map.querySelectorAll("rect")].map((card) => [card.getAttribute("x"), card.getAttribute("y")])).toEqual([
      ["100", "50"],
      ["500", "300"],
    ]);
    expect(map.querySelectorAll("line")).toHaveLength(1);
    expect(document.querySelectorAll("[aria-pressed] svg")).toHaveLength(1);
    const empty = screen.getByRole("button", { name: /^Empty/ });
    expect(empty.textContent).toBe("EmptyCanvas");
    expect(empty.querySelector("svg")).toBeNull();
  });

  it("falls back to a plain-text title", () => {
    seed({}, { Note: "" });
    const onPlace = vi.fn();
    render(<CanvasSurface canvas="Map" onPlace={onPlace} />);
    drop({ "text/plain": "  Note  " });
    expect(onPlace).toHaveBeenCalledWith("Note", { x: 290, y: 256 });
  });

  it("moves a card dragged with the pointer, without opening it", async () => {
    seed({ A: "0,0" }, { A: "" });
    const onMove = vi.fn();
    const onOpen = vi.fn();
    render(<CanvasSurface canvas="Map" onMove={onMove} onOpen={onOpen} />);
    const card = screen.getByRole("button", { name: /^A/ });
    const user = userEvent.setup();
    await user.pointer([
      { keys: "[MouseLeft>]", target: card, coords: { clientX: 10, clientY: 10 } },
      { target: card, coords: { clientX: 70, clientY: 40 } },
      { keys: "[/MouseLeft]", target: card },
    ]);
    expect(onMove).toHaveBeenCalledWith("A", { x: 60, y: 30 });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("drags a card with one finger only", () => {
    seed({ A: "0,0", B: "0,300" }, { A: "", B: "" });
    const onMove = vi.fn();
    render(<CanvasSurface canvas="Map" onMove={onMove} />);
    const [a, b] = [/^A/, /^B/].map((name) => screen.getByRole("button", { name }));
    press("pointerdown", a, 1);
    press("pointermove", a, 1, 10, 0);
    press("pointerdown", b, 2, 0, 300);
    press("pointermove", b, 2, 0, 380);
    press("pointermove", a, 1, 20, 0);
    press("pointerup", b, 2, 0, 380);
    press("pointerup", a, 1, 20, 0);
    expect(onMove.mock.calls).toEqual([["A", { x: 20, y: 0 }]]);
    expect(world()).toBe("translate(0px, 0px) scale(1)");
  });

  it("pinches when a second finger lands before the card under the first has moved", () => {
    seed({ A: "0,0" }, { A: "" });
    const onMove = vi.fn();
    render(<CanvasSurface canvas="Map" onMove={onMove} />);
    const card = screen.getByRole("button", { name: /^A/ });
    const background = screen.getByTestId("canvas-background");
    press("pointerdown", card, 1, 100, 100);
    press("pointerdown", background, 2, 200, 100);
    press("pointermove", background, 2, 300, 100);
    press("pointerup", background, 1, 100, 100);
    press("pointerup", background, 2, 300, 100);
    expect(world()).toBe("translate(-100px, -100px) scale(2)");
    expect(onMove).not.toHaveBeenCalled();
  });

  it("paints the selected, the dragged and then the dropped card on top, without moving them in the DOM", async () => {
    seed({ A: "0,0", B: "300,0", C: "600,0" }, { A: "", B: "", C: "" });
    render(<CanvasSurface canvas="Map" onMove={vi.fn()} />);
    const cards = [/^A/, /^B/, /^C/].map((name) => screen.getByRole("button", { name }));
    await userEvent.click(cards[0]);
    press("pointerdown", cards[1], 1);
    press("pointermove", cards[1], 1, 50, 20);
    expect(cards.map((card) => card.style.zIndex)).toEqual(["1", "2", ""]);
    expect([...screen.getByTestId("canvas-world").querySelectorAll("button")]).toEqual(cards);
    press("pointerup", cards[1], 1, 50, 20);
    expect(cards.map((card) => card.style.zIndex)).toEqual(["", "1", ""]);
  });

  it("saves nothing when the pointer is cancelled", () => {
    seed({ A: "0,0" }, { A: "" });
    const onMove = vi.fn();
    render(<CanvasSurface canvas="Map" onMove={onMove} />);
    const card = screen.getByRole("button", { name: /^A/ });
    press("pointerdown", card, 1);
    press("pointermove", card, 1, 50, 20);
    press("pointercancel", card, 1);
    press("pointermove", card, 1, 60, 20);
    expect(card.style.left).toBe("0px");
    press("pointerdown", card, 1);
    press("pointerup", card, 1);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("pans again when a card leaves the layout during its drag", () => {
    const store = seed({ A: "0,0" }, { A: "" });
    const onMove = vi.fn();
    const { rerender } = render(<CanvasSurface canvas="Map" onMove={onMove} />);
    const card = screen.getByRole("button", { name: /^A/ });
    press("pointerdown", card, 1);
    press("pointermove", card, 1, 50, 20);
    store.set("Map", new FakeTiddler({ title: "Map", tags: CANVAS_TAG, type: "application/json", text: "{}" }));
    rerender(<CanvasSurface canvas="Map" onMove={onMove} />);
    const background = screen.getByTestId("canvas-background");
    press("pointerdown", background, 1);
    press("pointermove", background, 1, 40, 20);
    expect(world()).toBe("translate(40px, 20px) scale(1)");
    expect(onMove).not.toHaveBeenCalled();
  });

  it("removes the selected card", async () => {
    seed({ A: "0,0" }, { A: "" });
    const onRemove = vi.fn();
    render(<CanvasSurface canvas="Map" onRemove={onRemove} />);
    expect(screen.queryByRole("button", { name: "Remove A from canvas" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Remove A from canvas" }));
    expect(onRemove).toHaveBeenCalledWith("A");
    expect(document.activeElement).toBe(screen.getByTestId("canvas-background"));
  });

  it("keeps the card buttons their size on screen", async () => {
    seed({ A: "0,200", B: "300,200" }, { A: addCanvasLink("", "Map", "B"), B: "" });
    render(<CanvasSurface canvas="Map" onRemove={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    for (const name of ["Remove A from canvas", "Link A to another card"]) {
      expect(screen.getByRole("button", { name }).style.transform).toBe("scale(1.2)");
    }
  });

  it("puts the card buttons above the card, or below it at the top edge of the pane", async () => {
    seed({ A: "0,200", B: "300,0" }, { A: "", B: "" });
    render(<CanvasSurface canvas="Map" onRemove={vi.fn()} />);
    const top = async (name: string) => {
      await userEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
      return screen.getByRole("button", { name: `Remove ${name} from canvas` }).style.top;
    };
    expect(await top("A")).toBe("172px");
    expect(await top("B")).toBe("92px");
  });

  const zoomOut = async (times: number) => {
    for (let i = 0; i < times; i++) await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
  };

  const inWorld = (name: string) => screen.getByTestId("canvas-world").contains(screen.getByRole("button", { name }));

  it("puts no button over a card's title or middle: without room it joins the bottom bar", async () => {
    seed({ A: "0,0", B: "0,108", C: "0,216" }, { A: "", B: addCanvasLink("", "Map", "C"), C: "" });
    render(<CanvasSurface canvas="Map" onRemove={vi.fn()} onDisconnect={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^C/ }));
    await zoomOut(6);
    expect(parseFloat(screen.getByRole("button", { name: "Remove C from canvas" }).style.top)).toBeGreaterThan(216);
    await userEvent.click(screen.getByRole("button", { name: /^B/ }));
    expect(inWorld("Remove B from canvas")).toBe(false);
  });

  it("keeps the card buttons above a bottom bar that has wrapped", () => {
    let barHeight = 24;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => barHeight);
    seed({ A: "0,0" }, { A: "" });
    render(<CanvasSurface canvas="Map" onRemove={vi.fn()} />);
    const fromFittedTop256ToTop540 = -284;
    fireEvent.wheel(screen.getByTestId("canvas-background"), { deltaY: fromFittedTop256ToTop540 });
    fireEvent.click(screen.getByRole("button", { name: /^A/ }));
    expect(inWorld("Remove A from canvas")).toBe(true);
    barHeight = 100;
    fireEvent.wheel(screen.getByTestId("canvas-background"), { deltaX: 1 });
    expect(inWorld("Remove A from canvas")).toBe(false);
  });

  it("renders once per pan or zoom, and settles when the bar's height follows the buttons", () => {
    let barHeight = () => 40;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => barHeight());
    seed({ A: "0,0" }, { A: "" });
    const onRender = vi.fn();
    render(
      <Profiler id="surface" onRender={onRender}>
        <CanvasSurface canvas="Map" onRemove={vi.fn()} />
      </Profiler>,
    );
    const commits = (init: WheelEventInit) => {
      onRender.mockClear();
      fireEvent.wheel(screen.getByTestId("canvas-background"), init);
      return onRender.mock.calls.length;
    };
    fireEvent.click(screen.getByRole("button", { name: /^A/ }));
    expect(commits({ deltaX: 1 })).toBe(1);
    expect(commits({ deltaY: -10, ctrlKey: true })).toBe(1);
    const tallWhileTheButtonIsBesideTheCard = () => (inWorld("Remove A from canvas") ? 400 : 40);
    barHeight = tallWhileTheButtonIsBesideTheCard;
    expect(commits({ deltaY: 100 })).toBeLessThan(4);
    expect(commits({ deltaY: 1 })).toBeLessThan(4);
  });

  it("draws no card or unlink buttons while linking", async () => {
    seed({ A: "0,200", B: "300,200" }, { A: addCanvasLink("", "Map", "B"), B: "" });
    render(<CanvasSurface canvas="Map" onRemove={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    expect(screen.queryByRole("button", { name: /^Remove|^Link/ })).toBeNull();
  });

  it("keeps the buttons of a cut-off card inside the pane, also after the pane is resized", async () => {
    let width = 800;
    let resized = () => {};
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    const oneRowOfTheBar = 40;
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(oneRowOfTheBar);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    seed({ A: "0,0" }, { A: "" });
    render(<CanvasSurface canvas="Map" onRemove={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    const startLeft = 290;
    const left = () => parseFloat(screen.getByRole("button", { name: "Remove A from canvas" }).style.left) + startLeft;
    const pan = (deltaX: number) => fireEvent.wheel(screen.getByTestId("canvas-background"), { deltaX });
    pan(-500);
    expect(left() + 500).toBe(800 - 24);
    pan(1000);
    expect(left() - 500).toBe(28);
    pan(-1100);
    expect(left() + 600).toBe(890 + 220 - 24);
    width = 900;
    act(() => resized());
    expect(left() + 600).toBe(900 - 24);
    fireEvent.wheel(screen.getByTestId("canvas-background"), { deltaY: -330 });
    expect(parseFloat(screen.getByRole("button", { name: "Remove A from canvas" }).style.top) + 586).toBe(528);
  });

  it("draws canvas links solid and other links between cards dashed", () => {
    seed(
      { A: "0,0", B: "300,0", C: "0,300" },
      { A: addCanvasLink("See [[C]] and [[Elsewhere]].", "Map", "B"), B: "", C: "" },
    );
    render(<CanvasSurface canvas="Map" />);
    expect(screen.getByTestId("edge A→B").getAttribute("data-kind")).toBe("canvas");
    expect(screen.getByTestId("edge A→C").getAttribute("data-kind")).toBe("link");
    expect(screen.queryByTestId("edge A→Elsewhere")).toBeNull();
  });

  it("connects the selected card to the next card clicked", async () => {
    seed({ A: "0,0", B: "300,0" }, { A: "", B: "" });
    const onConnect = vi.fn();
    const onOpen = vi.fn();
    render(<CanvasSurface canvas="Map" onConnect={onConnect} onOpen={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    onOpen.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.click(screen.getByRole("button", { name: /^B/ }));
    expect(onConnect).toHaveBeenCalledWith("A", "B");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("lists the drawn links of the selected card in a dialog behind one button, and removes them there", async () => {
    const links = ["B", "C"].reduce((text, to) => addCanvasLink(text, "Map", to), "See [[D]].");
    const store = seed({ A: "0,0", B: "300,0", C: "0,300", D: "300,300" }, { A: links, B: "", C: "", D: "" });
    const textOf = (title: string) => String(store.get(title)?.fields.text);
    const onDisconnect = vi.fn((from: string, to: string) =>
      store.set(from, new FakeTiddler({ title: from, text: removeCanvasLink(textOf(from), "Map", to) })),
    );
    const { rerender } = render(<CanvasSurface canvas="Map" onDisconnect={onDisconnect} />);
    expect(screen.queryByRole("button", { name: /^Links/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^D/ }));
    expect(screen.queryByRole("button", { name: /^Links/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    expect(screen.queryByRole("button", { name: /^Remove link/ })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Links (2)" }));
    const dialog = screen.getByRole("dialog", { name: "Links from A" });
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((item) => item.firstChild!.textContent),
    ).toEqual(["B", "C"]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove link from A to B" }));
    rerender(<CanvasSurface canvas="Map" onDisconnect={onDisconnect} />);
    expect(within(screen.getByRole("dialog")).getAllByRole("listitem")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Remove link from A to C" }));
    rerender(<CanvasSurface canvas="Map" onDisconnect={onDisconnect} />);
    expect(onDisconnect.mock.calls).toEqual([
      ["A", "B"],
      ["A", "C"],
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /^A/ })));
    expect(screen.queryByRole("button", { name: /^Links/ })).toBeNull();
  });

  it("leaves link mode on Escape, then clears the selection, and keeps those keys from the page", async () => {
    seed({ A: "0,0", B: "300,0" }, { A: "", B: "" });
    render(<CanvasSurface canvas="Map" onConnect={vi.fn()} />);
    const onPageKey = vi.fn();
    document.addEventListener("keydown", onPageKey);
    const card = screen.getByRole("button", { name: /^A/ });
    await userEvent.click(card);
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("Click a card to link A to it")).toBeNull();
    expect(card.getAttribute("aria-pressed")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect(card.getAttribute("aria-pressed")).toBe("false");
    expect(onPageKey).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(onPageKey).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", onPageKey);
  });

  it("keeps the focus on the canvas when Cancel or Escape removes the focused button", async () => {
    seed({ A: "0,0", B: "300,0" }, { A: addCanvasLink("", "Map", "B"), B: "" });
    render(<CanvasSurface canvas="Map" onRemove={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} />);
    const card = screen.getByRole("button", { name: /^A/ });
    await userEvent.click(card);
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(card);
    for (const name of ["Link A to another card", "Remove A from canvas", "Links (1)"]) {
      await userEvent.click(card);
      screen.getByRole("button", { name }).focus();
      await userEvent.keyboard("{Escape}");
      expect(document.activeElement).toBe(card);
    }
  });

  it("moves the focused card with the arrow keys, further with Shift", async () => {
    seed({ A: "0,0" }, { A: "" });
    const onMove = vi.fn();
    render(<CanvasSurface canvas="Map" onMove={onMove} />);
    screen.getByRole("button", { name: /^A/ }).focus();
    await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowUp}{/Shift}{Control>}{ArrowDown}{/Control}");
    expect(onMove.mock.calls).toEqual([
      ["A", { x: 10, y: 0 }, true],
      ["A", { x: 0, y: -50 }, true],
    ]);
    expect(world()).toBe("translate(0px, 0px) scale(1)");
  });

  it("pans with the arrow keys when the surface has the focus, not from its buttons", async () => {
    seed({ A: "0,0" }, { A: "" });
    const onMove = vi.fn();
    render(<CanvasSurface canvas="Map" onMove={onMove} />);
    screen.getByRole("button", { name: "Zoom in" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(world()).toBe("translate(0px, 0px) scale(1)");
    await userEvent.click(screen.getByTestId("canvas-background"));
    await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowDown}{/Shift}");
    expect(world()).toBe("translate(-40px, -200px) scale(1)");
    expect(onMove).not.toHaveBeenCalled();
  });

  it("brings a card focused from the keyboard into view, without scrolling the surface", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    seed({ A: "0,0", B: "2000,0" }, { A: "", B: "" });
    render(<CanvasSurface canvas="Map" onMove={vi.fn()} />);
    expect(screen.getByTestId("canvas-background").className).toContain("overflow-clip");
    const [a, b] = [/^A/, /^B/].map((name) => screen.getByRole("button", { name }));
    fireEvent.wheel(screen.getByTestId("canvas-background"), { deltaX: 3000 });
    const pannedAway = world();
    const byPointer = vi.spyOn(a, "matches").mockReturnValue(false);
    act(() => a.focus());
    expect(world()).toBe(pannedAway);
    byPointer.mockRestore();
    act(() => b.focus());
    const zoom = Number(/scale\((.*)\)/.exec(world())?.[1]);
    expect(world()).toContain(`translate(${400 - 2110 * zoom}px, `);
    fireEvent.wheel(screen.getByTestId("canvas-background"), { deltaX: 3000 });
    fireEvent.keyDown(b, { key: "ArrowRight" });
    expect(world()).toContain(`translate(${400 - 2120 * zoom}px, `);
  });

  it("brings the lower part of a grown card into view when it takes the focus", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("aria-pressed") ? 150 : 0;
    });
    seed({ A: "0,0" }, { A: "" });
    render(<CanvasSurface canvas="Map" />);
    fireEvent.wheel(screen.getByTestId("canvas-background"), { deltaY: -180 });
    act(() => screen.getByRole("button", { name: /^A/ }).focus());
    expect(world()).toBe("translate(290px, 225px) scale(1)");
  });

  it("ends link mode when the card it started from leaves the canvas", async () => {
    const store = seed({ A: "0,0", B: "300,0" }, { A: "", B: "" });
    const onConnect = vi.fn();
    const { rerender } = render(<CanvasSurface canvas="Map" onConnect={onConnect} />);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    const text = JSON.stringify({ B: "300,0" });
    store.set("Map", new FakeTiddler({ title: "Map", tags: CANVAS_TAG, type: "application/json", text }));
    rerender(<CanvasSurface canvas="Map" onConnect={onConnect} />);
    expect(screen.queryByText("Click a card to link A to it")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^B/ }));
    expect(onConnect).not.toHaveBeenCalled();
  });

  it("shows one remove button on a drawn link while the pointer is on its line or on the button", () => {
    vi.useFakeTimers();
    try {
      const text = ["B", "C"].reduce((all, to) => addCanvasLink(all, "Map", to), "See [[D]].");
      seed({ A: "0,0", B: "620,0", C: "0,300", D: "300,300" }, { A: text, B: "", C: "", D: "" });
      const onDisconnect = vi.fn();
      render(<CanvasSurface canvas="Map" onDisconnect={onDisconnect} />);
      const underRemovedButton = screen.getByTestId("canvas-world");
      const enter = (to: string) =>
        fireEvent(
          screen.getByTestId(`hover A→${to}`),
          new MouseEvent("pointerover", {
            bubbles: true,
            clientX: 300,
            clientY: 44,
            relatedTarget: underRemovedButton,
          }),
        );
      const button = () => screen.queryByRole("button", { name: /^Remove link/ });
      expect(button()).toBeNull();
      expect(screen.queryByTestId("hover A→D")).toBeNull();

      enter("B");
      expect(button()!.getAttribute("aria-label")).toBe("Remove link from A to B");
      expect([button()!.style.left, button()!.style.top]).toEqual(["328px", "44px"]);
      fireEvent.pointerLeave(screen.getByTestId("hover A→B"));
      fireEvent.pointerEnter(button()!);
      act(() => void vi.runAllTimers());
      fireEvent.click(button()!);
      expect(onDisconnect.mock.calls).toEqual([["A", "B"]]);

      enter("C");
      expect(button()!.getAttribute("aria-label")).toBe("Remove link from A to C");
      fireEvent.pointerLeave(screen.getByTestId("hover A→C"));
      act(() => void vi.runAllTimers());
      expect(button()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("pans when the canvas is dragged by a drawn link", () => {
    seed({ A: "0,0", B: "620,0" }, { A: addCanvasLink("", "Map", "B"), B: "" });
    render(<CanvasSurface canvas="Map" onDisconnect={vi.fn()} />);
    const line = screen.getByTestId("hover A→B");
    press("pointerdown", line, 1, 300, 44);
    press("pointermove", line, 1, 330, 54);
    expect(world()).toBe("translate(30px, 10px) scale(1)");
  });
});
