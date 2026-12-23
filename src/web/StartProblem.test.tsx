import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { showProblem, StartGate } from "./StartProblem";

afterEach(() => {
  act(() => showProblem(null));
  cleanup();
});

const open = () =>
  render(
    <StartGate>
      <p>The wiki</p>
    </StartGate>,
  );

describe("StartGate", () => {
  it("shows the app until something keeps it from opening, then again after", () => {
    open();
    expect(screen.getByText("The wiki")).toBeTruthy();
    act(() => showProblem({ title: "Closed", text: "Why", action: { label: "Try again", run: vi.fn() } }));
    expect(screen.queryByText("The wiki")).toBeNull();
    expect(screen.getByRole("heading", { name: "Closed" })).toBeTruthy();
    act(() => showProblem(null));
    expect(screen.getByText("The wiki")).toBeTruthy();
  });

  it("runs the chosen action, and says why when it fails", async () => {
    const run = vi.fn(async () => {
      throw new Error("Sign-in is unavailable right now.");
    });
    open();
    act(() => showProblem({ title: "Closed", text: "Why", action: { label: "Sign in", run } }));
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in" }));
    expect(run).toHaveBeenCalledOnce();
    expect(screen.getByText("Sign-in is unavailable right now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" }).hasAttribute("disabled")).toBe(false);
  });
});
