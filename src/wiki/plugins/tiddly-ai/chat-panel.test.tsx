import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiChatPanel } from "./chat-panel";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";

type PendingRun = { options: Omit<AiRunOptions, "cwd">; resolve: (result: AiRunResult) => void; reject: (error: Error) => void };

const fakeApi = (available = true) => {
  const runs: PendingRun[] = [];
  const api: TiddlyAiApi = {
    run: vi.fn(
      (options: Omit<AiRunOptions, "cwd">) =>
        new Promise<AiRunResult>((resolve, reject) => {
          runs.push({ options, resolve, reject });
          options.signal?.addEventListener("abort", () => reject(new Error("AI run cancelled")));
        }),
    ),
    complete: vi.fn(),
    status: vi.fn().mockResolvedValue({ available, version: available ? "2.1 (Claude Code)" : null, error: available ? null : "not found" }),
  };
  return { api, runs };
};

const result = (text: string, providerSessionId = "s1"): AiRunResult => ({ text, providerSessionId, costUsd: null, editedFiles: false });

const send = (text: string) => {
  fireEvent.change(screen.getByPlaceholderText(/ask claude/i), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};

afterEach(() => {
  cleanup();
});

describe("AiChatPanel", () => {
  it("streams the reply and resumes the same conversation on the next turn", async () => {
    const { api, runs } = fakeApi();
    render(<AiChatPanel api={api} focusedTitle="Note" />);
    await screen.findByText(/2\.1 \(Claude Code\)/);

    send("Summarize this");
    expect(screen.getByText("Summarize this")).toBeTruthy();
    expect(runs[0].options).toMatchObject({ prompt: "Summarize this" });
    expect(runs[0].options.systemPrompt).toContain('"Note"');
    expect(runs[0].options.resumeSessionId).toBeUndefined();

    act(() => {
      runs[0].options.onEvent?.({ kind: "textDelta", text: "Short " });
      runs[0].options.onEvent?.({ kind: "textDelta", text: "summary" });
    });
    expect(screen.getByText("Short summary")).toBeTruthy();
    await act(async () => runs[0].resolve(result("Short summary")));

    send("Shorter");
    await waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[1].options.resumeSessionId).toBe("s1");
  });

  it("lists tools the agent used", async () => {
    const { api, runs } = fakeApi();
    render(<AiChatPanel api={api} focusedTitle={null} />);
    send("Fix the typo");
    act(() => runs[0].options.onEvent?.({ kind: "toolUse", id: "t1", name: "Edit", input: { file_path: "/w/tiddlers/Note.tid" } }));
    expect(screen.getByText("Edit Note.tid")).toBeTruthy();
  });

  it("Stop cancels the run and New chat forgets the conversation", async () => {
    const { api, runs } = fakeApi();
    render(<AiChatPanel api={api} focusedTitle={null} />);
    send("one");
    await act(async () => runs[0].resolve(result("ok")));
    send("two");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await screen.findByText(/cancelled/i);

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(screen.queryByText("one")).toBeNull();
    send("three");
    expect(runs[2].options.resumeSessionId).toBeUndefined();
  });

  it("shows run errors", async () => {
    const { api, runs } = fakeApi();
    render(<AiChatPanel api={api} focusedTitle={null} />);
    send("hi");
    await act(async () => runs[0].reject(new Error("Not logged in")));
    expect(screen.getByText(/Not logged in/)).toBeTruthy();
  });

  it("explains how to set up Claude Code when the CLI is missing", async () => {
    const { api } = fakeApi(false);
    render(<AiChatPanel api={api} focusedTitle={null} />);
    expect(await screen.findByText(/install claude code/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
