import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiActionPanel, AiActionsMenu, dismissRun } from "./actions-menu";
import type { TiddlyAiApi } from "./client";

const fakeApi = () => {
  let finish: (text: string) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const api: TiddlyAiApi = {
    run: vi.fn(),
    status: vi.fn(async () => ({ available: true, version: "1", error: null })),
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
    config: {} as Record<string, Record<string, unknown>>,
    save: vi.fn(),
    recordVersion: vi.fn(async () => {}),
    notify: vi.fn(),
  };
  const menu = render(
    <AiActionsMenu
      api={ai.api}
      getFields={(of) => {
        if (of?.startsWith("$:/config/")) return host.config[of];
        return host.note && { ...host.note };
      }}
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
  const sent = async () => {
    await start();
    await waitFor(() => expect(ai.api.complete).toHaveBeenCalled());
    const [, options] = vi.mocked(ai.api.complete).mock.calls[0];
    return { provider: options?.provider, model: options?.model, textOnly: options?.textOnly };
  };
  return { user, ai, host, menu, start, click, sent };
};

afterEach(() => {
  dismissRun("Note");
  cleanup();
});

const missing = async () => ({ available: false, version: null, error: "not found" });
const useCodex = { "$:/config/tiddly-ai/orchestrator-provider": { text: "codex" } };

describe("AI actions", () => {
  it("run on the orchestrator's provider, without tools", async () => {
    const { host, sent, ai } = setup("Summarize");
    host.config = useCodex;
    expect(await sent()).toEqual({ provider: "codex", model: undefined, textOnly: true });
    expect(ai.api.status).toHaveBeenCalledWith("codex");
  });

  it.each([
    ["an own key", "openai", "gpt-9", { openai: true }],
    ["another own key", "anthropic", "text-b", { anthropic: true }],
    ["the hosted service", "hosted", "open", {}],
  ])("use %s when the orchestrator's program is missing", async (_case, provider, model, saved) => {
    const { ai, sent } = setup("Summarize");
    ai.api.status = vi.fn(missing);
    ai.api.keys = {
      status: async () =>
        (["anthropic", "openai"] as const).map((id) => ({
          provider: id,
          configured: id in saved,
          baseUrl: null,
        })),
      set: vi.fn(),
      clear: vi.fn(),
    };
    ai.api.listModels = async (of) =>
      of === "openai" ? ["whisper-9", "gpt-9-tts", "gpt-9-instruct", "gpt-9"] : ["a-embed", "text-b"];
    ai.api.hostedModels = async () =>
      [
        { id: "paid", locked: true },
        { id: "open", locked: false },
      ] as Awaited<ReturnType<NonNullable<TiddlyAiApi["hostedModels"]>>>;
    expect(await sent()).toEqual({ provider, model, textOnly: true });
  });

  it("use a custom server's instruct model, which chats", async () => {
    const { ai, sent } = setup("Summarize");
    ai.api.status = vi.fn(missing);
    ai.api.keys = {
      status: async () => [{ provider: "custom", configured: true, baseUrl: "http://localhost:11434/v1" }],
      set: vi.fn(),
      clear: vi.fn(),
    };
    ai.api.listModels = async () => ["nomic-embed-text", "qwen2.5-7b-instruct"];
    expect(await sent()).toEqual({ provider: "custom", model: "qwen2.5-7b-instruct", textOnly: true });
  });

  it("keep the orchestrator's program, and its error, when nothing else is ready", async () => {
    const { ai, host, sent } = setup("Summarize");
    host.config = useCodex;
    ai.api.status = vi.fn(missing);
    ai.api.hostedModels = async () => Promise.reject(new Error("Sign in"));
    expect(await sent()).toEqual({ provider: "codex", model: undefined, textOnly: true });
  });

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
