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
  return {
    api,
    finish: (text: string) => finish(text),
    fail: (error: Error) => fail(error),
  };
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

  it.each([
    ["edited", { title: "Note", text: "typed meanwhile" }, /changed/i],
    ["trashed or renamed", undefined, /removed or renamed/i],
  ])("writes nothing when the note was %s during the run", async (_case, later, message) => {
    const user = userEvent.setup();
    const { api, finish } = fakeApi();
    const save = vi.fn();
    let note: Record<string, unknown> | undefined = {
      title: "Note",
      text: "Long body",
    };
    render(<AiActionsMenu api={api} getFields={() => note} save={save} />);

    await user.click(screen.getByRole("button", { name: "AI actions" }));
    await user.click(await screen.findByRole("button", { name: "Improve writing" }));
    note = later;
    await act(async () => finish("Better."));
    expect(save).not.toHaveBeenCalled();
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("merges tags into the ones the note has when the reply arrives, and compares after open editors save", async () => {
    const user = userEvent.setup();
    const { api, finish } = fakeApi();
    const save = vi.fn();
    const note = { title: "Note", text: "Long body", tags: [] as string[] };
    render(<AiActionsMenu api={api} getFields={() => ({ ...note })} save={save} />);

    await user.click(screen.getByRole("button", { name: "AI actions" }));
    await user.click(await screen.findByRole("button", { name: "Suggest tags" }));
    note.tags = ["Mine"];
    await act(async () => finish("Rust"));
    expect(save).toHaveBeenLastCalledWith({ tags: ["Mine", "Rust"] });

    await user.click(screen.getByRole("button", { name: "AI actions" }));
    await user.click(await screen.findByRole("button", { name: "Improve writing" }));
    const type = () => (note.text = "typed, not yet saved");
    window.addEventListener("tiddly:save-now", type);
    await act(async () => finish("Better."));
    window.removeEventListener("tiddly:save-now", type);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("reports a refusal outside the menu when the menu is gone", async () => {
    const user = userEvent.setup();
    const { api, finish } = fakeApi();
    const notify = vi.fn();
    let note: Record<string, unknown> | undefined = {
      title: "Note",
      text: "x",
    };
    const { unmount } = render(<AiActionsMenu api={api} getFields={() => note} notify={notify} save={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "AI actions" }));
    await user.click(await screen.findByRole("button", { name: "Summarize" }));
    unmount();
    note = undefined;
    await act(async () => finish("A summary."));
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/removed or renamed/));
  });
});
