import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CONFIRM_EVENT, type ConfirmEvent } from "../lib/confirm";
import { AgentDock } from "./agent-dock";
import { createAgentStore } from "./agent-store";
import type { AiRunOptions, AiRunResult, TiddlyAiApi } from "./client";

type PendingRun = {
  options: Omit<AiRunOptions, "cwd">;
  resolve: (result: AiRunResult) => void;
};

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
        : {
            available: true,
            version: provider === "codex" ? "codex-cli 0.177.4" : "2.1.346 (Claude Code)",
            error: null,
          },
    ),
  };
  return { api, runs };
};

let activeStore: ReturnType<typeof createAgentStore>;

const setup = (codexAvailable = true) => {
  const { api, runs } = fakeApi(codexAvailable);
  const store = createAgentStore(api);
  activeStore = store;
  store.addChat({ kind: "orchestrator", title: "Orchestrator" });
  const onOrchestratorProvider = vi.fn();
  render(<AgentDock api={api} onOrchestratorProvider={onOrchestratorProvider} store={store} />);
  return { api, runs, store, onOrchestratorProvider, user: userEvent.setup() };
};

const windows = () => screen.queryAllByRole("region");
const list = () => within(screen.getByRole("list", { name: "Agent chats" }));
const expandDock = async (user: ReturnType<typeof userEvent.setup>) => {
  if (!screen.queryByRole("list", { name: "Agent chats" }))
    await user.click(screen.getByRole("button", { name: /^AI Agents/ }));
};
const newChat = async (user: ReturnType<typeof userEvent.setup>) => {
  await expandDock(user);
  act(() => {
    activeStore.addChat({});
  });
  return within(windows()[windows().length - 1]);
};
const orchestratorPanel = () => within(screen.getByRole("group", { name: "Orchestrator" }));

afterEach(() => cleanup());

describe("AgentDock", () => {
  it("starts as a collapsed bar and expands to the chat list above the always-open orchestrator", async () => {
    const { user } = setup();
    const toggle = screen.getByRole("button", { name: /^AI Agents/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("list", { name: "Agent chats" })).toBeNull();
    expect(windows()).toHaveLength(0);
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(list().queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "New chat" })).toBeNull();
    expect(screen.getAllByRole("textbox")).toEqual([orchestratorPanel().getByPlaceholderText(/ask the agent/i)]);
    expect(windows()).toHaveLength(0);
    const parts = [
      screen.getByRole("list", { name: "Agent chats" }),
      screen.getByRole("group", { name: "Orchestrator" }),
    ];
    expect(parts[0].compareDocumentPosition(parts[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const controls = ["Agent settings", "Minimise agents"].map((name) => screen.getByRole("button", { name }));
    expect(controls[0].compareDocumentPosition(controls[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(controls[1]);
    expect(screen.queryByRole("list", { name: "Agent chats" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Minimise agents" })).toBeNull();
  });

  it("shows Agent settings in a popover, so the dock's header stays where it is", async () => {
    const { user } = setup();
    await expandDock(user);
    await user.click(screen.getByRole("button", { name: "Agent settings" }));
    const select = screen.getByRole("combobox", { name: "Orchestrator provider" });
    expect(document.querySelector(".tiddly-agent-dock")?.contains(select)).toBe(false);
    await user.click(screen.getByRole("button", { name: "Agent settings" }));
    expect(screen.queryByRole("combobox", { name: "Orchestrator provider" })).toBeNull();
  });

  describe("replies that arrive out of sight", () => {
    const ASK = 'Which?\n```options\n{"question": "Which notes?", "options": ["All"]}\n```';
    const bar = () => screen.getByRole("button", { name: /^AI Agents/ }).textContent;
    const reply = async (runs: PendingRun[], id: string, text: string) => {
      act(() => void activeStore.send(id, "Go"));
      await act(async () =>
        runs[runs.length - 1].resolve({ text, providerSessionId: "s", costUsd: null, editedFiles: false }),
      );
    };

    it("counts them on the bar until the chat is shown", async () => {
      const { runs, store, user } = setup();
      await reply(runs, "orchestrator", ASK);
      expect(bar()).toBe("AI Agents1 needs input");
      const id = store.addChat({ kind: "task", title: "Card" });
      await reply(runs, id, "Done.");
      expect(bar()).toBe("AI Agents1 needs input");
      await expandDock(user);
      expect(bar()).toBe("AI Agents1 new reply");
      await user.click(list().getByRole("button", { name: "Card" }));
      expect(bar()).toBe("AI Agents");
      await user.click(screen.getByRole("button", { name: "Minimise agents" }));
      expect(bar()).toBe("AI Agents");
    });

    it("counts a minimised window, and not a turn the user stopped", async () => {
      const { runs, store } = setup();
      const id = store.addChat({});
      act(() => store.setMinimized(id, true));
      await reply(runs, id, "Done.");
      expect(bar()).toBe("AI Agents1 new reply");
      act(() => store.setMinimized(id, false));
      expect(bar()).toBe("AI Agents");
      act(() => void store.send("orchestrator", "Go"));
      await act(async () => store.stop("orchestrator"));
      expect(bar()).toBe("AI Agents");
    });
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
    expect(screen.getByRole("button", { name: /^AI Agents/ }).querySelector('[role="status"]')).toBeTruthy();
    await act(async () =>
      runs[0].resolve({
        text: "Done.",
        providerSessionId: "s1",
        costUsd: null,
        editedFiles: false,
      }),
    );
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

  it("asks before it deletes a chat from the list", async () => {
    let answer: (confirmed: boolean) => void = () => {};
    const ask = (event: Event) => {
      event.preventDefault();
      answer = (event as ConfirmEvent).detail.answer;
    };
    window.addEventListener(CONFIRM_EVENT, ask);
    const { user } = setup();
    await newChat(user);
    await user.click(list().getByRole("button", { name: "Delete Chat 1" }));
    await act(async () => answer(false));
    expect(windows()).toHaveLength(1);
    await user.click(list().getByRole("button", { name: "Delete Chat 1" }));
    await act(async () => answer(true));
    expect(windows()).toHaveLength(0);
    expect(list().queryAllByRole("listitem")).toHaveLength(0);
    window.removeEventListener(CONFIRM_EVENT, ask);
  });

  it("follows the answer unless the user scrolled up, and always on the user's own send", async () => {
    const { runs, user } = setup();
    const chat = await newChat(user);
    const box = chat.getByPlaceholderText(/ask the agent/i);
    const log = chat.getByRole("log");
    let height = 1000;
    Object.defineProperties(log, {
      scrollHeight: { get: () => height },
      clientHeight: { get: () => 300 },
    });
    const stream = (text: string) => {
      height += 100;
      act(() => runs[0].options.onEvent?.({ kind: "textDelta", text }));
    };
    await user.type(box, "long{Enter}");
    stream("one");
    expect(log.scrollTop).toBe(height);
    log.scrollTop = 0;
    fireEvent.scroll(log);
    stream("two");
    expect(log.scrollTop).toBe(0);
    await act(async () =>
      runs[0].resolve({
        text: "ok",
        providerSessionId: "s",
        costUsd: null,
        editedFiles: false,
      }),
    );
    await user.type(box, "again{Enter}");
    expect(log.scrollTop).toBe(height);
  });

  describe("chat windows that do not fit", () => {
    const resize = (width: number) =>
      act(() => {
        vi.stubGlobal("innerWidth", width);
        window.dispatchEvent(new Event("resize"));
      });
    const names = () => windows().map((window) => window.getAttribute("aria-label"));
    afterEach(() => vi.unstubAllGlobals());

    it("hides the windows opened longest ago and keeps their drafts", async () => {
      const { user } = setup();
      resize(1280);
      for (let i = 0; i < 3; i++) await newChat(user);
      await user.type(within(windows()[0]).getByPlaceholderText(/ask the agent/i), "keep me");
      await newChat(user);
      expect(names()).toEqual(["Chat 2", "Chat 3", "Chat 4"]);
      await user.click(list().getByRole("button", { name: "Chat 1" }));
      expect(names()).toEqual(["Chat 1", "Chat 3", "Chat 4"]);
      expect(within(windows()[0]).getByDisplayValue("keep me")).toBeTruthy();
      resize(1600);
      expect(names()).toEqual(["Chat 1", "Chat 2", "Chat 3", "Chat 4"]);
    });

    it("shows one full-width chat on a phone", async () => {
      vi.stubGlobal("matchMedia", () => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
      const { user } = setup();
      await newChat(user);
      await newChat(user);
      expect(names()).toEqual(["Chat 2"]);
      expect(windows()[0].className).toContain("inset-x-0");
      expect(within(windows()[0]).queryByRole("button", { name: "Minimise chat" })).toBeNull();
      await user.click(within(windows()[0]).getByRole("button", { name: "Close chat" }));
      expect(names()).toEqual(["Chat 1"]);
    });
  });

  it("opens a chat window when the orchestrator calls open_chat", async () => {
    const { runs, user } = setup();
    await expandDock(user);
    await user.type(orchestratorPanel().getByPlaceholderText(/ask the agent/i), "Start a reading list chat{Enter}");
    expect(runs[0].options.chatTools).toBe(true);
    act(() =>
      runs[0].options.onEvent?.({
        kind: "toolUse",
        id: "t",
        name: "mcp__tiddly__open_chat",
        input: { title: "Reading list", prompt: "Draft a reading list" },
      }),
    );
    const chat = within(screen.getByRole("region", { name: "Reading list" }));
    expect(chat.getByText("Draft a reading list")).toBeTruthy();
    expect(runs[1].options.prompt).toBe("Draft a reading list");
    expect(list().getByRole("button", { name: "Reading list" })).toBeTruthy();
    expect(orchestratorPanel().getByText(/Opened chat Reading list/)).toBeTruthy();
  });

  it("talks to the orchestrator inside the dock, without a separate window", async () => {
    const { runs, store, user } = setup();
    await expandDock(user);
    await user.type(orchestratorPanel().getByPlaceholderText(/ask the agent/i), "Tidy my inbox{Enter}");
    expect(runs[0].options.prompt).toBe("Tidy my inbox");
    act(() => runs[0].options.onEvent?.({ kind: "textDelta", text: "On it" }));
    expect(orchestratorPanel().getByText("On it")).toBeTruthy();
    expect(windows()).toHaveLength(0);
    expect(store.getSnapshot()[0].kind).toBe("orchestrator");
  });

  it("each chat picks its provider; the orchestrator's comes from Agent settings", async () => {
    const { runs, onOrchestratorProvider, user } = setup();
    const chat = await newChat(user);
    expect(chat.queryByRole("button", { name: "Codex" })).toBeNull();
    await user.click(chat.getByRole("button", { name: "Configure" }));
    const config = within(await screen.findByRole("dialog", { name: "Configure Chat 1" }));
    const providerSelect = config.getByRole("combobox", {
      name: "Provider",
    }) as HTMLSelectElement;
    expect(providerSelect.value).toBe("claude");
    await user.selectOptions(providerSelect, "Codex");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await chat.findByText("codex-cli 0.177.4");
    await user.type(chat.getByPlaceholderText(/ask the agent/i), "hi");
    await user.click(chat.getByRole("button", { name: "Send" }));
    expect(runs[0].options.provider).toBe("codex");

    expect(orchestratorPanel().queryByRole("button", { name: "Configure" })).toBeNull();
    expect(orchestratorPanel().getByText(/set in Agent settings/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Agent settings" }));
    const orchestratorSelect = screen.getByRole("combobox", {
      name: "Orchestrator provider",
    }) as HTMLSelectElement;
    expect(orchestratorSelect.value).toBe("claude");
    await user.selectOptions(orchestratorSelect, "Codex");
    expect(onOrchestratorProvider).toHaveBeenCalledWith("codex");
  });

  it("picks a hosted model; paid models are locked on the free plan", async () => {
    const { api, runs, user } = setup();
    const prices = { input: 1, output: 5, cacheWrite: null, cacheRead: null };
    api.hostedModels = vi.fn(async () => [
      {
        id: "luna",
        provider: "anthropic",
        tier: "sync" as const,
        locked: false,
        list: prices,
        tiddly: prices,
      },
      {
        id: "big",
        provider: "openai",
        tier: "pro" as const,
        locked: true,
        list: prices,
        tiddly: prices,
      },
    ]);
    const chat = await newChat(user);
    await user.click(chat.getByRole("button", { name: "Configure" }));
    const config = within(await screen.findByRole("dialog"));
    await user.selectOptions(config.getByRole("combobox", { name: "Provider" }), "Tiddly AI");
    const model = (await config.findByRole("combobox", {
      name: "Model",
    })) as HTMLSelectElement;
    expect((config.getByRole("option", { name: "big · Pro" }) as HTMLOptionElement).disabled).toBe(true);
    await user.selectOptions(model, "luna");
    await user.keyboard("{Escape}");
    await user.type(chat.getByPlaceholderText(/ask the agent/i), "hi");
    await user.click(chat.getByRole("button", { name: "Send" }));
    expect(runs[0].options).toMatchObject({
      provider: "hosted",
      model: "luna",
    });
  });

  it("own-key providers list models from the saved key and need one picked", async () => {
    const { api, runs, user } = setup();
    api.listModels = vi.fn(async () => ["gpt-x", "gpt-y"]);
    const chat = await newChat(user);
    await user.click(chat.getByRole("button", { name: "Configure" }));
    const config = within(await screen.findByRole("dialog"));
    await user.selectOptions(config.getByRole("combobox", { name: "Provider" }), "OpenAI (own key)");
    await user.keyboard("{Escape}");
    expect((chat.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(chat.getByRole("button", { name: "Configure" }));
    await user.selectOptions(
      await within(await screen.findByRole("dialog")).findByRole("combobox", {
        name: "Model",
      }),
      "gpt-y",
    );
    await user.keyboard("{Escape}");
    await user.type(chat.getByPlaceholderText(/ask the agent/i), "hi");
    await user.click(chat.getByRole("button", { name: "Send" }));
    expect(api.listModels).toHaveBeenCalledWith("openai");
    expect(runs[0].options).toMatchObject({
      provider: "openai",
      model: "gpt-y",
    });
  });

  it("offers an upgrade when a hosted turn is refused for the plan", async () => {
    const { runs, user } = setup();
    const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    const chat = await newChat(user);
    const id = activeStore.getSnapshot()[1].id;
    act(() => activeStore.setProvider(id, "hosted", "big"));
    await user.type(chat.getByPlaceholderText(/ask the agent/i), "hi");
    await user.click(chat.getByRole("button", { name: "Send" }));
    expect(chat.queryByRole("button", { name: "Upgrade" })).toBeNull();
    act(() =>
      runs[0].options.onEvent?.({
        kind: "quota",
        remaining: 0,
        upgradeRequired: true,
      }),
    );
    expect(chat.getByText("This needs the Sync or Pro plan.")).toBeTruthy();
    await user.click(chat.getByRole("button", { name: "Upgrade" }));
    expect(post).toHaveBeenCalledWith({ type: "tiddly:open-settings", tab: "ai" }, "*");
  });

  it("opens the AI tab of Settings from Agent settings", async () => {
    const { user } = setup();
    const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    await expandDock(user);
    await user.click(screen.getByRole("button", { name: "Agent settings" }));
    await user.click(screen.getByRole("button", { name: "AI providers…" }));
    expect(post).toHaveBeenCalledWith({ type: "tiddly:open-settings", tab: "ai" }, "*");
  });

  const shellSays = (type: string) =>
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: window, data: { type } }));
    });

  it("starts a chat with any provider from New chat", async () => {
    const { store, user } = setup();
    await expandDock(user);
    await user.click(screen.getByRole("button", { name: "New chat" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Claude",
      "Codex",
      "Tiddly AI",
      "Anthropic (own key)",
      "OpenAI (own key)",
      "OpenRouter (own key)",
      "Custom endpoint (own key)",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Anthropic (own key)" }));
    expect(windows().map((window) => window.getAttribute("aria-label"))).toEqual(["Chat 1"]);
    expect(store.getSnapshot()[1].provider).toBe("anthropic");
    expect(within(windows()[0]).getByText("Anthropic (own key) · no model chosen")).toBeTruthy();
  });

  it("points to New chat when a CLI is missing", async () => {
    const { api, user } = setup();
    api.status = vi.fn(async () => ({ available: false, version: null, error: null }));
    await expandDock(user);
    expect(await orchestratorPanel().findByText(/own API key or Tiddly AI instead, choose New chat/)).toBeTruthy();
  });

  it.each(["tiddly:settings-closed", "tiddly:window-focused"])(
    "asks for the API key in Settings and checks again on %s",
    async (type) => {
      const { api, store, user } = setup();
      const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
      let saved = false;
      api.status = vi.fn(async () => ({ available: saved, version: null, error: saved ? null : "No API key saved" }));
      const chat = await newChat(user);
      act(() => store.setProvider(store.getSnapshot()[1].id, "anthropic", "luna"));
      expect(await chat.findByText(/Add your Anthropic API key in Settings, AI tab/)).toBeTruthy();
      await user.click(chat.getByRole("button", { name: "Add key" }));
      expect(post).toHaveBeenCalledWith({ type: "tiddly:open-settings", tab: "ai" }, "*");
      saved = true;
      shellSays(type);
      await vi.waitFor(() => expect(chat.queryByText(/API key in Settings/)).toBeNull());
      expect((chat.getByPlaceholderText(/ask the agent/i) as HTMLTextAreaElement).disabled).toBe(false);
      post.mockRestore();
    },
  );

  it("does not check an available provider again on focus or a Settings close", async () => {
    const { api, user } = setup();
    api.status = vi.fn(async () => ({ available: true, version: "stub 1.0", error: null }));
    const chat = await newChat(user);
    await chat.findByText("stub 1.0");
    const calls = vi.mocked(api.status).mock.calls.length;
    shellSays("tiddly:window-focused");
    shellSays("tiddly:settings-closed");
    expect(api.status).toHaveBeenCalledTimes(calls);
  });

  it("shows an options card from the reply and sends the chosen answer as the next turn", async () => {
    const { runs, user } = setup();
    const chat = await newChat(user);
    await user.type(chat.getByPlaceholderText(/ask the agent/i), "Plan the board");
    await user.click(chat.getByRole("button", { name: "Send" }));
    const reply = 'Which view?\n```options\n{"question":"View?","options":["Kanban","List"]}\n```';
    await act(async () =>
      runs[0].resolve({
        text: reply,
        providerSessionId: "s1",
        costUsd: null,
        editedFiles: false,
      }),
    );
    expect(chat.getByText("Which view?")).toBeTruthy();
    expect(chat.queryByText(/```options/)).toBeNull();
    await user.click(chat.getByRole("radio", { name: "Kanban" }));
    await user.click(chat.getByRole("button", { name: "Submit" }));
    expect(runs[1].options).toMatchObject({
      prompt: "View?: Kanban",
      resumeSessionId: "s1",
    });
    expect(chat.getAllByRole("radio").every((radio) => radio.matches(":disabled"))).toBe(true);
  });

  it("explains how to install a missing provider CLI", async () => {
    const { user } = setup(false);
    const chat = await newChat(user);
    await user.click(chat.getByRole("button", { name: "Configure" }));
    await user.selectOptions(
      within(await screen.findByRole("dialog")).getByRole("combobox", {
        name: "Provider",
      }),
      "Codex",
    );
    await user.keyboard("{Escape}");
    expect(await chat.findByText(/install codex/i)).toBeTruthy();
    expect((chat.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  const dispatchHtml5Drag = (from: HTMLElement, to: HTMLElement) => {
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? "",
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(from, { dataTransfer });
    fireEvent.dragOver(to, { dataTransfer });
    fireEvent.drop(to, { dataTransfer });
  };

  it("reorders chats by dragging them in the list", async () => {
    const { store, user } = setup();
    await newChat(user);
    await newChat(user);
    const item = (name: string) => list().getByRole("button", { name }).closest("li") as HTMLElement;
    dispatchHtml5Drag(item("Chat 2"), item("Chat 1"));
    expect(store.getSnapshot().map((chat) => chat.title)).toEqual(["Orchestrator", "Chat 2", "Chat 1"]);
  });

  it("reorders open chat windows by dragging one header onto another", async () => {
    const { store, user } = setup();
    await newChat(user);
    await newChat(user);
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

  describe("tasks that wait for the user", () => {
    const waiting = (tasks: { title: string; chatId: string }[]) => {
      const { api } = fakeApi();
      const store = createAgentStore(api);
      store.addChat({ kind: "orchestrator", title: "Orchestrator" });
      const chatId = store.addChat({ kind: "task", title: "Pick name" });
      store.setOpen(chatId, false);
      const onOpenNote = vi.fn();
      render(
        <AgentDock
          api={api}
          needsInput={[{ title: "Pick name", chatId }, ...tasks]}
          onOpenNote={onOpenNote}
          onOrchestratorProvider={vi.fn()}
          store={store}
        />,
      );
      return { chatId, onOpenNote, user: userEvent.setup() };
    };

    it("counts them in the collapsed bar and opens a task's chat from the list", async () => {
      const { user } = waiting([]);
      expect(screen.getByRole("button", { name: /^AI Agents/ }).textContent).toContain("1 needs input");
      await expandDock(user);
      const tasks = within(screen.getByRole("list", { name: "Needs your input" }));
      await user.click(tasks.getByRole("button", { name: "Pick name" }));
      expect(screen.getByRole("region", { name: "Pick name" })).toBeTruthy();
    });

    it("opens the note of a task whose chat is gone, even if another chat has its id", async () => {
      const { chatId, onOpenNote, user } = waiting([
        { title: "Old task", chatId: "gone" },
        { title: "Other task", chatId: "chat-0" },
      ]);
      expect(chatId).toBe("chat-0");
      await expandDock(user);
      await user.click(screen.getByRole("button", { name: "Old task" }));
      await user.click(screen.getByRole("button", { name: "Other task" }));
      expect(onOpenNote.mock.calls).toEqual([["Old task"], ["Other task"]]);
      expect(windows()).toHaveLength(0);
    });

    it("collapses on a phone when a note opens, because the dock would cover the note", async () => {
      vi.stubGlobal("matchMedia", () => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
      const { onOpenNote, user } = waiting([{ title: "Old task", chatId: "gone" }]);
      await expandDock(user);
      await user.click(screen.getByRole("button", { name: "Old task" }));
      expect(onOpenNote).toHaveBeenCalledWith("Old task");
      expect(screen.queryByRole("button", { name: "Old task" })).toBeNull();
      vi.unstubAllGlobals();
    });
  });

  it("opens the board from a button beside the arrow, without expanding or collapsing", async () => {
    const { api } = fakeApi();
    const store = createAgentStore(api);
    const onOpenBoard = vi.fn();
    const dock = (board?: () => void) => (
      <AgentDock api={api} onOpenBoard={board} onOrchestratorProvider={vi.fn()} store={store} />
    );
    const { rerender } = render(dock(onOpenBoard));
    const user = userEvent.setup();
    const names = () => screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    const toggle = screen.getByRole("button", { name: /^AI Agents/ });

    expect(names()).toEqual([null, "Agent board", "Expand agents"]);
    await user.click(screen.getByRole("button", { name: "Agent board" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    await user.click(screen.getByRole("button", { name: "Expand agents" }));
    expect(names()).toEqual([null, "Agent settings", "Agent board", "Minimise agents", null]);
    await user.click(screen.getByRole("button", { name: "Agent board" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(onOpenBoard).toHaveBeenCalledTimes(2);

    rerender(dock());
    expect(screen.queryByRole("button", { name: "Agent board" })).toBeNull();
  });

  it("collapses on a phone when the board opens, because it would cover the board", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const { api } = fakeApi();
    const store = createAgentStore(api);
    render(<AgentDock api={api} onOpenBoard={vi.fn()} onOrchestratorProvider={vi.fn()} store={store} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Expand agents" }));
    await user.click(screen.getByRole("button", { name: "Agent board" }));
    expect(screen.getByRole("button", { name: /^AI Agents/ }).getAttribute("aria-expanded")).toBe("false");
    vi.unstubAllGlobals();
  });
});
