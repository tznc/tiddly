import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { confirmRun } from "./babel-ui";

let endOnScreen: (visible: boolean) => void;
const watched = vi.fn();

const ask = async (code: string) => {
  const answered = vi.fn();
  void confirmRun({ title: "Note", lang: "sh", interpreter: "sh", dir: "", code }).then(answered);
  await waitFor(() => expect(watched).toHaveBeenCalled());
  watched.mockClear();
  return answered;
};

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const runButtons = () => [button("Run once"), button("Trust this block")];

describe("run confirm dialog", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          endOnScreen = (isIntersecting) => act(() => callback([{ isIntersecting }]));
        }
        observe = watched;
        disconnect() {}
      },
    );
  });
  afterEach(async () => {
    if (screen.queryByRole("dialog")) await userEvent.click(button("Cancel"));
    vi.unstubAllGlobals();
  });

  it("keeps both run buttons off until the end of the code was on screen", async () => {
    const answered = await ask(`echo hi${"\n".repeat(40)}rm -rf x\n`);
    endOnScreen(false);
    expect(screen.getByText("41 lines")).toBeTruthy();
    expect(button("More code below")).toBeTruthy();
    for (const run of runButtons()) {
      expect(run.disabled).toBe(true);
      const why = document.getElementById(run.getAttribute("aria-describedby") ?? "");
      expect(why?.textContent).toContain("More code below");
    }

    endOnScreen(true);
    endOnScreen(false);
    expect(runButtons().map((run) => run.disabled)).toEqual([false, false]);
    await userEvent.click(button("Run once"));
    expect(answered).toHaveBeenCalledWith("once");
  });

  it("can be read to the end with the keyboard, one box height at a time", async () => {
    await ask("a\nb");
    endOnScreen(false);
    const code = screen.getByRole("region", { name: "Code to run" });
    expect(code.tabIndex).toBe(0);
    Object.defineProperties(code, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 500 },
    });
    button("More code below").focus();
    await userEvent.keyboard("{Enter}");
    expect(code.scrollTop).toBeGreaterThan(0);
    expect(code.scrollTop).toBeLessThanOrEqual(100);
  });

  it("asks for no scrolling when the code fits, and starts over for the next block", async () => {
    await ask("echo hi\n");
    endOnScreen(true);
    expect(screen.getByText("1 line")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "More code below" })).toBeNull();
    expect(runButtons().map((run) => run.disabled)).toEqual([false, false]);

    await userEvent.click(button("Cancel"));
    await ask("echo again");
    expect(runButtons().map((run) => run.disabled)).toEqual([true, true]);
  });

  it("starts over when another block replaces the open one", async () => {
    await ask("echo hi");
    endOnScreen(true);
    await ask("echo other");
    expect(runButtons().map((run) => run.disabled)).toEqual([true, true]);
  });
});
