import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { showNotice } from "../lib/notice";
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
});
