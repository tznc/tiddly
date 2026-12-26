import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiActionPanel, AiActionsMenu, dismissRun } from "./actions-menu";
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

const setup = (action: string, note: Record<string, unknown> | undefined = { title: "Note", text: "Long body" }) => {
  const user = userEvent.setup();
  const ai = fakeApi();
  const host = {
    note: note as Record<string, unknown> | undefined,
    save: vi.fn(),
    recordVersion: vi.fn(async () => {}),
    notify: vi.fn(),
  };
  const menu = render(
    <AiActionsMenu
      api={ai.api}
      getFields={() => host.note && { ...host.note }}
      notify={host.notify}
      recordVersion={host.recordVersion}
      save={host.save}
      title="Note"
    />,
  );
  const start = async () => {
    await user.click(screen.getByRole("button", { name: "AI actions" }));
    await user.click(await screen.findByRole("button", { name: action }));
  };
  const click = (name: string) => user.click(screen.getByRole("button", { name }));
  return { user, ai, host, menu, start, click };
};

afterEach(() => {
  dismissRun("Note");
  cleanup();
});

describe("AI actions", () => {
  it("shows a rewrite before it replaces the note, and records the present text first", async () => {
    render(<AiActionPanel title="Note" />);
    const { ai, host, start, click } = setup("Improve writing");
    await start();
    await act(async () => ai.finish("Better."));
    expect(screen.getByText("Better.")).toBeTruthy();
    expect(host.save).not.toHaveBeenCalled();

    await click("Replace note");
    expect(host.save).toHaveBeenCalledWith({ text: "Better." });
    expect(host.recordVersion.mock.invocationCallOrder[0]).toBeLessThan(host.save.mock.invocationCallOrder[0]);
    expect(screen.queryByRole("region")).toBeNull();

    await start();
    await act(async () => ai.finish("Worse."));
    await click("Cancel");
    expect(host.save).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the note was edited", { title: "Note", text: "typed meanwhile" }, /changed/i, undefined],
    ["the note was trashed or renamed", undefined, /removed or renamed/i, undefined],
    ["its version cannot be recorded", { title: "Note", text: "Long body" }, /disk full/, new Error("disk full")],
  ])("does not replace when %s", async (_case, later, message, failure) => {
    render(<AiActionPanel title="Note" />);
    const { ai, host, start, click } = setup("Improve writing");
    if (failure) host.recordVersion.mockRejectedValue(failure);
    await start();
    await act(async () => ai.finish("Better."));
    host.note = later;
    await click("Replace note");
    expect(await screen.findByText(message)).toBeTruthy();
    expect(host.save).not.toHaveBeenCalled();
  });

  it("adds a summary as a quote above the text the note has now", async () => {
    render(<AiActionPanel title="Note" />);
    const { ai, host, user, start, click } = setup("Summarize");
    await start();
    await act(async () => ai.finish("A summary."));
    expect(host.save).not.toHaveBeenCalled();
    await click("Copy");
    expect(await navigator.clipboard.readText()).toBe("A summary.");
    host.note = { title: "Note", text: "typed meanwhile" };
    await user.click(screen.getByRole("button", { name: "Add to note" }));
    expect(host.save).toHaveBeenCalledWith({ text: "> A summary.\n\ntyped meanwhile" });
  });

  it("stops the run, and drops a reply that still arrives", async () => {
    render(<AiActionPanel title="Note" />);
    const { ai, host, start, click } = setup("Summarize");
    await start();
    expect(screen.getByText(/working/i)).toBeTruthy();
    await click("Stop");
    expect(vi.mocked(ai.api.complete).mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => ai.finish("Late."));
    expect(screen.queryByRole("region")).toBeNull();
    expect(host.notify).not.toHaveBeenCalled();
  });

  it("keeps the run and its error when the menu and the panel go and come back", async () => {
    const { ai, host, menu, start } = setup("Suggest tags");
    const panel = render(<AiActionPanel title="Note" />);
    await start();
    menu.unmount();
    panel.unmount();
    await act(async () => ai.fail(new Error("Not logged in")));
    expect(host.notify).toHaveBeenCalledWith("Not logged in");
    render(<AiActionPanel title="Note" />);
    expect(screen.getByText("Not logged in")).toBeTruthy();
    expect(host.save).not.toHaveBeenCalled();
  });

  it("merges tags into the ones the note has when the reply arrives, and compares after open editors save", async () => {
    render(<AiActionPanel title="Note" />);
    const { ai, host, start } = setup("Suggest tags");
    await start();
    host.note = { title: "Note", text: "Long body", tags: ["Mine"] };
    await act(async () => ai.finish("Rust"));
    expect(host.save).toHaveBeenLastCalledWith({ tags: ["Mine", "Rust"] });

    await start();
    const type = () => (host.note = { title: "Note", text: "typed, not yet saved" });
    window.addEventListener("tiddly:save-now", type);
    await act(async () => ai.finish("Rust"));
    window.removeEventListener("tiddly:save-now", type);
    expect(screen.getByText(/changed/i)).toBeTruthy();
    expect(host.save).toHaveBeenCalledTimes(1);
  });
});
