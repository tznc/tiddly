import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emitEvent, resetTauriMocks, setCommandHandler } from "../tests/setup";
import UiZoomSettings from "./UiZoomSettings";

describe("UI zoom setting", () => {
  const save = vi.fn(({ percent }: { percent: number }) => percent);

  beforeEach(() => {
    save.mockClear();
    setCommandHandler("ui_zoom", () => 100);
    setCommandHandler("set_ui_zoom", save as never);
  });
  afterEach(resetTauriMocks);

  it("shows the saved zoom as a slider that reads out the percentage", async () => {
    render(<UiZoomSettings />);
    const slider = await screen.findByRole("slider", { name: "UI zoom" });
    expect(slider.getAttribute("aria-valuetext")).toBe("100%");
    expect(slider.getAttribute("aria-valuemin")).toBe("50");
    expect(slider.getAttribute("aria-valuemax")).toBe("200");
    expect(screen.getByText("100%")).toBeTruthy();
  });

  it("moves 5% for each arrow key and saves it", async () => {
    const user = userEvent.setup();
    render(<UiZoomSettings />);
    (await screen.findByRole("slider")).focus();
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowLeft}");
    expect(save.mock.calls.map(([args]) => args.percent)).toEqual([105, 110, 105]);
    expect(screen.getByText("105%")).toBeTruthy();
  });

  it("saves a quick drag once, when the pointer is released", async () => {
    render(<UiZoomSettings />);
    const thumb = await screen.findByRole("slider");
    const slider = thumb.closest<HTMLElement>("[data-slot=slider]") as HTMLElement;
    slider.getBoundingClientRect = () => new DOMRect(0, 0, 150, 10);
    Object.assign(thumb, { setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => true });
    const point = (type: string, clientX: number) =>
      thumb.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX }));
    act(() => {
      point("pointerdown", 50);
      point("pointermove", 60);
      point("pointermove", 75);
      expect(save).not.toHaveBeenCalled();
      point("pointerup", 75);
    });
    expect(save.mock.calls.map(([args]) => args.percent)).toEqual([125]);
    expect(screen.getByText("125%")).toBeTruthy();
  });

  it("follows a change made with the shortcut", async () => {
    render(<UiZoomSettings />);
    const slider = await screen.findByRole("slider");
    act(() => emitEvent("ui-zoom-changed", 125));
    expect(slider.getAttribute("aria-valuenow")).toBe("125");
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    ["on a phone", () => null],
    ["on the web", () => Promise.reject("ui_zoom is not available on the web")],
  ])("shows nothing %s", async (_where, answer) => {
    setCommandHandler("ui_zoom", answer);
    const { container } = render(<UiZoomSettings />);
    await act(async () => {});
    expect(container.innerHTML).toBe("");
  });
});
