import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LEAVING_EVENT, type Notice, showNotice, UNSAVED_EVENT, type Unsaved } from "../lib/notice";
import { installNotice } from "./notice";

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const show = (text: string, run?: () => void) =>
  act(async () => showNotice({ text, action: run && { label: "Undo", run } }));

describe("notice", () => {
  beforeAll(() => act(async () => installNotice()));
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(async () => {
    await wait(8000);
    cleanup();
    vi.useRealTimers();
  });

  it("says what happened for 8 seconds, and a new one replaces it", async () => {
    await show("Marked done");
    expect(screen.getByRole("status").textContent).toBe("Marked done");
    await wait(7000);
    await show("Moved “Plan” to Trash");
    await wait(7000);
    expect(screen.getByRole("status").textContent).toBe("Moved “Plan” to Trash");
    await wait(1000);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("stays while its button has the focus, and runs the action once", async () => {
    const undo = vi.fn();
    await show("Marked done", undo);
    const button = screen.getByRole("button", { name: "Undo" });
    act(() => button.focus());
    await wait(20_000);
    act(() => button.blur());
    await wait(7000);
    fireEvent.click(button);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("gives F8 the way to its button, and Escape or the action the way back", async () => {
    const undo = vi.fn();
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    await show("Marked done", undo);
    const button = screen.getByRole("button", { name: "Undo" });
    expect(button.getAttribute("aria-keyshortcuts")).toBe("F8");
    fireEvent.keyDown(field, { key: "F8" });
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(document.activeElement).toBe(field);

    fireEvent.keyDown(field, { key: "F8" });
    fireEvent.click(button);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field);
    field.remove();
  });

  it("shows the key only to someone who uses the keyboard", async () => {
    const hint = () => screen.queryByText("F8");
    fireEvent.pointerDown(document.body);
    await show("Marked done", () => {});
    expect(hint()).toBeNull();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(hint()).not.toBeNull();
    await show("Nothing to undo");
    expect(hint()).toBeNull();
  });

  describe("of changes that are not saved", () => {
    const FULL = "No space left on device (os error 28)";
    const TEXT = "Not saved: No space left on device. Retrying…";
    const report = (...failed: Unsaved) =>
      act(async () => void window.dispatchEvent(new CustomEvent(UNSAVED_EVENT, { detail: failed })));
    const shown = () => screen.getByRole("status").querySelector("span")?.textContent ?? "";
    const close = () => fireEvent.click(screen.getByRole("button", { name: "Close" }));
    afterEach(() => report());

    it("stays until all are saved, and comes back after another notice", async () => {
      await report(["A", FULL]);
      await wait(60_000);
      expect(shown()).toBe(TEXT);
      await show("Marked done");
      expect(shown()).toBe("Marked done");
      await wait(8000);
      expect(shown()).toBe(TEXT);
      await report();
      expect(shown()).toBe("");
    });

    it("stays closed while the same saves fail, and shows for another note or reason", async () => {
      await report(["A", FULL]);
      close();
      await report(["A", FULL]);
      expect(shown()).toBe("");
      await report(["A", FULL], ["B", FULL]);
      expect(shown()).toBe(TEXT);
      close();
      await report(["A", FULL], ["B", "Permission denied."]);
      expect(shown()).toBe("Not saved: Permission denied. Retrying…");
      close();
      await report();
      await report(["A", FULL]);
      expect(shown()).toBe(TEXT);
    });

    it("makes way for a notice about leaving", async () => {
      const leaving = (detail: Notice | null) =>
        act(async () => void window.dispatchEvent(new CustomEvent(LEAVING_EVENT, { detail })));
      const run = vi.fn();
      const cancel = vi.fn(() => leaving(null));
      await report(["A", FULL]);
      await show("Marked done");
      await leaving({ text: "Leaving", action: { label: "Close anyway", run }, cancel });
      await wait(60_000);
      expect(shown()).toBe("Leaving");
      fireEvent.click(screen.getByRole("button", { name: "Close anyway" }));
      expect(run).toHaveBeenCalledOnce();
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
      expect(shown()).toBe(TEXT);
    });

    it("leaves a missing wiki folder to the notice of the shell", async () => {
      await report(["A", "Cannot find the wiki folder /w/tiddlers."]);
      expect(shown()).toBe("");
    });
  });
});
