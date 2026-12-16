import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentDock } from "./agent-dock";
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
  store.addChat({ kind: "orchestrator", title: "Orchestrator" });
  const onOrchestratorProvider = vi.fn();
  render(<AgentDock api={api} onOrchestratorProvider={onOrchestratorProvider} store={store} />);
  return { api, runs, store, onOrchestratorProvider, user: userEvent.setup() };
};

const windows = () => screen.queryAllByRole("region");
const list = () => within(screen.getByRole("list", { name: "Agent chats" }));
const newChat = async (user: ReturnType<typeof userEvent.setup>) => {
  if (!screen.queryByRole("list", { name: "Agent chats" })) await user.click(screen.getByRole("button", { name: /^Agents/ }));
  await user.click(screen.getByRole("button", { name: "New chat" }));
  return within(windows()[windows().length - 1]);
};

afterEach(() => cleanup());

describe("AgentDock", () => {
  it("starts as a collapsed bar and expands to list the chats, orchestrator first", async () => {
    const { user } = setup();
    const toggle = screen.getByRole("button", { name: /^Agents/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("list", { name: "Agent chats" })).toBeNull();
    expect(windows()).toHaveLength(0);
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(list().getAllByRole("listitem").map((item) => item.textContent)).toEqual([expect.stringContaining("Orchestrator")]);
    const controls = ["Agent settings", "Minimise agents"].map((name) => screen.getByRole("button", { name }));
    expect(controls[0].compareDocumentPosition(controls[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(controls[1]);
    expect(screen.queryByRole("list", { name: "Agent chats" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Minimise agents" })).toBeNull();
  });

  it("opens a new chat window and streams a reply into it", async () => {
    const { runs, user } = setup();
    const chat = await newChat(user);
    await chat.findByText("2.1.346 (Claude Code)");
    await user.type(chat.getByPlaceholderText(/ask the agent/i), "Summarize");
    await user.click(chat.getByRole("button", { name: "Send" }));
    act(() => runs[0].options.onEvent?.({ kind: "textDelta", text: "Partial" }));
    expect(chat.getByText("Partial")).toBeTruthy();
    expect(chat.getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(list().getByRole("status", { name: "Working" })).toBeTruthy();
    expect(chat.getByRole("status", { name: "Working" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Agents/ }).querySelector('[role="status"]')).toBeTruthy();
    await act(async () => runs[0].resolve({ text: "Done.", providerSessionId: "s1", costUsd: null, editedFiles: false }));
    expect(chat.getByText("Done.")).toBeTruthy();
    expect(screen.queryAllByRole("status")).toHaveLength(0);
  });

  it("closes a window, reopens it from the list, and minimises it to its header", async () => {
    const { user } = setup();
    const chat = await newChat(user);
    const headerButtons = within(screen.getByRole("region", { name: "Chat 1" }).querySelector("header") as HTMLElement)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"))
      .filter(Boolean);
    expect(headerButtons).toEqual(["Configure", "Minimise chat", "Close chat"]);
    await user.click(chat.getByRole("button", { name: "Minimise chat" }));
    expect(chat.queryByPlaceholderText(/ask the agent/i)).toBeNull();
    await user.click(chat.getByRole("button", { name: "Expand chat" }));
    expect(chat.getByPlaceholderText(/ask the agent/i)).toBeTruthy();
    await user.click(chat.getByRole("button", { name: "Close chat" }));
    expect(windows()).toHaveLength(0);
    await user.click(list().getByRole("button", { name: "Chat 1" }));
    expect(windows().map((window) => window.getAttribute("aria-label"))).toEqual(["Chat 1"]);
  });

  it("deletes chats from the list, but never the orchestrator", async () => {
    const { user } = setup();
    await newChat(user);
    expect(list().queryByRole("button", { name: "Delete Orchestrator" })).toBeNull();
    await user.click(list().getByRole("button", { name: "Delete Chat 1" }));
    expect(windows()).toHaveLength(0);
    expect(list().getAllByRole("listitem")).toHaveLength(1);
  });

  it("each chat picks its provider; the orchestrator's comes from Agent settings", async () => {
    const { runs, onOrchestratorProvider, user } = setup();
    const chat = await newChat(user);
    expect(chat.queryByRole("button", { name: "Codex" })).toBeNull();
    await user.click(chat.getByRole("button", { name: "Configure" }));
    const config = within(await screen.findByRole("dialog", { name: "Configure Chat 1" }));
    expect(config.getByRole("button", { name: "Claude" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(config.getByRole("button", { name: "Codex" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await chat.findByText("codex-cli 0.177.4");
    await user.type(chat.getByPlaceholderText(/ask the agent/i), "hi");
    await user.click(chat.getByRole("button", { name: "Send" }));
    expect(runs[0].options.provider).toBe("codex");

    await user.click(list().getByRole("button", { name: "Orchestrator" }));
    const orchestrator = within(screen.getByRole("region", { name: "Orchestrator" }));
    expect(orchestrator.queryByRole("button", { name: "Configure" })).toBeNull();
    expect(orchestrator.getByText(/set in Agent settings/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Agent settings" }));
    const settings = within(screen.getByRole("group", { name: "Orchestrator provider" }));
    expect(settings.getByRole("button", { name: "Claude" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(settings.getByRole("button", { name: "Codex" }));
    expect(onOrchestratorProvider).toHaveBeenCalledWith("codex");
  });

  it("shows an options card from the reply and sends the chosen answer as the next turn", async () => {
    const { runs, user } = setup();
    const chat = await newChat(user);
    await user.type(chat.getByPlaceholderText(/ask the agent/i), "Plan the board");
    await user.click(chat.getByRole("button", { name: "Send" }));
    const reply = 'Which view?\n```options\n{"question":"View?","options":["Kanban","List"]}\n```';
    await act(async () => runs[0].resolve({ text: reply, providerSessionId: "s1", costUsd: null, editedFiles: false }));
    expect(chat.getByText("Which view?")).toBeTruthy();
    expect(chat.queryByText(/```options/)).toBeNull();
    await user.click(chat.getByRole("radio", { name: "Kanban" }));
    await user.click(chat.getByRole("button", { name: "Submit" }));
    expect(runs[1].options).toMatchObject({ prompt: "View?: Kanban", resumeSessionId: "s1" });
    expect(chat.getAllByRole("radio").every((radio) => radio.matches(":disabled"))).toBe(true);
  });

  it("explains how to install a missing provider CLI", async () => {
    const { user } = setup(false);
    const chat = await newChat(user);
    await user.click(chat.getByRole("button", { name: "Configure" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Codex" }));
    expect(await chat.findByText(/install codex/i)).toBeTruthy();
    expect((chat.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  const dispatchHtml5Drag = (from: HTMLElement, to: HTMLElement) => {
    const data = new Map<string, string>();
    const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "", effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(from, { dataTransfer });
    fireEvent.dragOver(to, { dataTransfer });
    fireEvent.drop(to, { dataTransfer });
  };

  it("reorders chats by dragging them in the list", async () => {
    const { store, user } = setup();
    await newChat(user);
    await user.click(screen.getByRole("button", { name: "New chat" }));
    const item = (name: string) => list().getByRole("button", { name }).closest("li") as HTMLElement;
    dispatchHtml5Drag(item("Chat 2"), item("Chat 1"));
    expect(store.getSnapshot().map((chat) => chat.title)).toEqual(["Orchestrator", "Chat 2", "Chat 1"]);
  });

  it("reorders open chat windows by dragging one header onto another", async () => {
    const { store, user } = setup();
    await newChat(user);
    await user.click(screen.getByRole("button", { name: "New chat" }));
    const header = (name: string) => screen.getByRole("region", { name }).querySelector("header") as HTMLElement;
    dispatchHtml5Drag(header("Chat 1"), header("Chat 2"));
    expect(store.getSnapshot().map((chat) => chat.title)).toEqual(["Orchestrator", "Chat 2", "Chat 1"]);
  });

  it("sends with Enter, adds a line with Shift+Enter, and labels the send icon with a tooltip", async () => {
    const { runs, user } = setup();
    const chat = await newChat(user);
    const box = chat.getByPlaceholderText(/ask the agent/i);
    expect(box.tagName).toBe("TEXTAREA");
    await user.type(box, "first line{Shift>}{Enter}{/Shift}second line");
    expect(runs).toHaveLength(0);
    expect((box as HTMLTextAreaElement).value).toBe("first line\nsecond line");
    await user.hover(chat.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("tooltip")).toHaveProperty("textContent", expect.stringContaining("Send"));
    await user.type(box, "{Enter}");
    expect(runs[0].options.prompt).toBe("first line\nsecond line");
    expect((box as HTMLTextAreaElement).value).toBe("");
  });
});
