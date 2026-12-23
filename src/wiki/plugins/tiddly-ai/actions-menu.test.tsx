import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiActionsMenu } from "./actions-menu";
import type { TiddlyAiApi } from "./client";

const fakeApi = () => {
  let finish: (text: string) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const api: TiddlyAiApi = {
    run: vi.fn(),
    status: vi.fn(),
    complete: vi.fn(
      () =>
        new Promise<string>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    ),
  };
  return { api, finish: (text: string) => finish(text), fail: (error: Error) => fail(error) };
};

afterEach(() => cleanup());

describe("AiActionsMenu", () => {
  it("runs the chosen action on the tiddler and saves the result", async () => {
    const user = userEvent.setup();
    const { api, finish } = fakeApi();
    const save = vi.fn();
    render(<AiActionsMenu api={api} getFields={() => ({ title: "Note", text: "Long body" })} save={save} />);

    await user.click(screen.getByRole("button", { name: "AI actions" }));
    await user.click(await screen.findByRole("button", { name: "Summarize" }));
    expect(api.complete).toHaveBeenCalledWith(
      expect.stringContaining("Long body"),
      expect.objectContaining({ systemPrompt: expect.any(String) }),
    );
    expect(screen.getByText(/working/i)).toBeTruthy();

    await act(async () => finish("A summary."));
    expect(save).toHaveBeenCalledWith({ summary: "A summary." });
  });

  it("shows the error when the run fails", async () => {
    const user = userEvent.setup();
    const { api, fail } = fakeApi();
    const save = vi.fn();
    render(<AiActionsMenu api={api} getFields={() => ({ title: "Note", text: "x" })} save={save} />);

    await user.click(screen.getByRole("button", { name: "AI actions" }));
    await user.click(await screen.findByRole("button", { name: "Suggest tags" }));
    await act(async () => fail(new Error("Not logged in")));
    expect(await screen.findByText("Not logged in")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });
});
