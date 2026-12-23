import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addCanvasLink, CANVAS_TAG } from "./canvas-core";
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

afterEach(cleanup);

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

  it("removes a canvas link from the selected card", async () => {
    seed({ A: "0,0", B: "300,0" }, { A: addCanvasLink("", "Map", "B"), B: "" });
    const onDisconnect = vi.fn();
    render(<CanvasSurface canvas="Map" onDisconnect={onDisconnect} />);
    expect(screen.queryByRole("button", { name: "Remove link from A to B" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Remove link from A to B" }));
    expect(onDisconnect).toHaveBeenCalledWith("A", "B");
  });
});
