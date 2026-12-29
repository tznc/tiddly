import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

  it("zooms in and out with the zoom buttons", async () => {
    seed({ A: "0,0" }, { A: "" });
    render(<CanvasSurface canvas="Map" />);
    expect(screen.getByText("100%")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("120%")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByText("100%")).toBeTruthy();
  });

  it("shows titles only when zoomed out below 40%", async () => {
    seed({ A: "0,0" }, { A: "Body text" });
    render(<CanvasSurface canvas="Map" />);
    for (let i = 0; i < 6; i++) await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.queryByText("Body text")).toBeNull();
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

  it("previews a card that is itself a canvas by its kind", () => {
    seed({ Map: "0,0" }, {});
    render(<CanvasSurface canvas="Map" />);
    expect(screen.getByRole("button", { name: /^Map/ }).textContent).toBe("MapCanvas");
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
      ["A", { x: 10, y: 0 }],
      ["A", { x: 0, y: -50 }],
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
    expect(world()).toBe("translate(290px, 256px) scale(1)");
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
      // As after a removal: the button that was under the pointer is gone, so no pointerout comes first.
      const relatedTarget = screen.getByTestId("canvas-world");
      const enter = (to: string) =>
        fireEvent(
          screen.getByTestId(`hover A→${to}`),
          new MouseEvent("pointerover", { bubbles: true, clientX: 300, clientY: 44, relatedTarget }),
        );
      const button = () => screen.queryByRole("button", { name: /^Remove link/ });
      expect(button()).toBeNull();
      expect(screen.queryByTestId("hover A→D")).toBeNull();

      enter("B");
      expect(button()!.getAttribute("aria-label")).toBe("Remove link from A to B");
      // On the line, but not under the pointer.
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
