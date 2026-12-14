import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentPanes } from "./agent-panes";
import { createAgentStore } from "./agent-store";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";

type PendingRun = { options: Omit<AiRunOptions, "cwd">; resolve: (result: AiRunResult) => void };

const fakeApi = (codexAvailable = true) => {
  const runs: PendingRun[] = [];
  const api: TiddlyAiApi = {
    run: vi.fn(
      (options: Omit<AiRunOptions, "cwd">) =>
        new Promise<AiRunResult>((resolve, reject) => {
          runs.push({ options, resolve });
          options.signal?.addEventListener("abort", () => reject(new Error("AI run cancelled")));
        }),
    ),
    complete: vi.fn(),
    status: vi.fn(async (provider = "claude") =>
      provider === "codex" && !codexAvailable
        ? { available: false, version: null, error: "'codex' not found" }
        : { available: true, version: provider === "codex" ? "codex-cli 0.177.4" : "2.1.346 (Claude Code)", error: null },
    ),
  };
  return { api, runs };
};

const setup = (codexAvailable = true) => {
  const { api, runs } = fakeApi(codexAvailable);
  const store = createAgentStore(api);
  render(<AgentPanes api={api} store={store} />);
  return { api, runs, store, user: userEvent.setup() };
};

const panes = () => screen.getAllByRole("region");

afterEach(() => cleanup());

describe("AgentPanes", () => {
  it("starts with one chat and streams a reply into it", async () => {
    const { runs, user } = setup();
    expect(panes()).toHaveLength(1);
    const pane = within(panes()[0]);
    await pane.findByText("2.1.346 (Claude Code)");
    await user.type(pane.getByPlaceholderText(/ask the agent/i), "Summarize");
    await user.click(pane.getByRole("button", { name: "Send" }));
    act(() => runs[0].options.onEvent?.({ kind: "textDelta", text: "Partial" }));
    expect(pane.getByText("Partial")).toBeTruthy();
    expect(pane.getByRole("button", { name: "Stop" })).toBeTruthy();
    await act(async () => runs[0].resolve({ text: "Done.", providerSessionId: "s1", costUsd: null, editedFiles: false }));
    expect(pane.getByText("Done.")).toBeTruthy();
  });

  it("splits into stacked chats that each pick their provider", async () => {
    const { runs, user } = setup();
    await user.click(screen.getByRole("button", { name: "New chat" }));
    expect(panes()).toHaveLength(2);
    const second = within(panes()[1]);
    await user.click(second.getByRole("button", { name: "Codex" }));
    await second.findByText("codex-cli 0.177.4");
    await user.type(second.getByPlaceholderText(/ask the agent/i), "hi");
    await user.click(second.getByRole("button", { name: "Send" }));
    expect(runs[0].options.provider).toBe("codex");
  });

  it("minimises a chat to its header and restores it", async () => {
    const { user } = setup();
    const pane = within(panes()[0]);
    await user.click(pane.getByRole("button", { name: "Minimise chat" }));
    expect(pane.queryByPlaceholderText(/ask the agent/i)).toBeNull();
    await user.click(pane.getByRole("button", { name: "Expand chat" }));
    expect(pane.getByPlaceholderText(/ask the agent/i)).toBeTruthy();
  });

  it("closes a chat", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await user.click(within(panes()[1]).getByRole("button", { name: "Close chat" }));
    expect(panes()).toHaveLength(1);
  });

  it("shows an options card from the reply and sends the chosen answer as the next turn", async () => {
    const { runs, user } = setup();
    const pane = within(panes()[0]);
    await user.type(pane.getByPlaceholderText(/ask the agent/i), "Plan the board");
    await user.click(pane.getByRole("button", { name: "Send" }));
    const reply = 'Which view?\n```options\n{"question":"View?","options":["Kanban","List"]}\n```';
    await act(async () => runs[0].resolve({ text: reply, providerSessionId: "s1", costUsd: null, editedFiles: false }));
    expect(pane.getByText("Which view?")).toBeTruthy();
    expect(pane.queryByText(/```options/)).toBeNull();
    await user.click(pane.getByRole("radio", { name: "Kanban" }));
    await user.click(pane.getByRole("button", { name: "Submit" }));
    expect(runs[1].options).toMatchObject({ prompt: "View?: Kanban", resumeSessionId: "s1" });
    expect(pane.getAllByRole("radio").every((radio) => radio.matches(":disabled"))).toBe(true);
  });

  it("pins the orchestrator: it has no close button and stays first", async () => {
    const { api } = fakeApi();
    const store = createAgentStore(api);
    store.addChat({ title: "Notes" });
    store.addChat({ kind: "orchestrator", title: "Orchestrator" });
    render(<AgentPanes api={api} store={store} />);
    expect(panes().map((pane) => pane.getAttribute("aria-label"))).toEqual(["Orchestrator", "Notes"]);
    expect(within(panes()[0]).queryByRole("button", { name: "Close chat" })).toBeNull();
    expect(within(panes()[1]).getByRole("button", { name: "Close chat" })).toBeTruthy();
  });

  it("explains how to install a missing provider CLI", async () => {
    const { user } = setup(false);
    const pane = within(panes()[0]);
    await user.click(pane.getByRole("button", { name: "Codex" }));
    expect(await pane.findByText(/install codex/i)).toBeTruthy();
    expect((pane.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
