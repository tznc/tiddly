import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentBoard } from "./board";
import { addReply, type BoardWiki } from "./coordinator";
import { AGENT_TASK_TAG } from "./orchestrator";

class FakeTiddler {
  fields: Record<string, unknown>;
  constructor(...parts: (Record<string, unknown> | { fields: Record<string, unknown> } | undefined)[]) {
    this.fields = Object.assign({}, ...parts.map((part) => (part && "fields" in part ? part.fields : part)));
  }
}

const fakeWiki = () => {
  const tiddlers = new Map<string, FakeTiddler>();
  const listeners = new Set<(changes: Record<string, unknown>) => void>();
  const wiki: BoardWiki = {
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    getTiddler: (title) => tiddlers.get(title),
    addTiddler: (tiddler) => tiddlers.set(String((tiddler as FakeTiddler).fields.title), tiddler as FakeTiddler),
    filterTiddlers: (filter) => {
      const tag = filter.match(/tag\[([^\]]+)\]/)?.[1] ?? AGENT_TASK_TAG;
      return [...tiddlers.values()]
        .filter((t) => String(t.fields.tags ?? "") === tag)
        .map((t) => String(t.fields.title));
    },
  };
  const add = (title: string, status: string, extra: Record<string, unknown> = {}) =>
    wiki.addTiddler(
      new FakeTiddler({ title, tags: AGENT_TASK_TAG, "agent-status": status, text: `Brief ${title}`, ...extra }),
    );
  return { wiki, tiddlers, add, fireChange: () => listeners.forEach((listener) => listener({})) };
};

afterEach(() => cleanup());

describe("AgentBoard", () => {
  it("offers Answer on a card that waits for input, and opens its note when no chat can take it", async () => {
    const { wiki, add } = fakeWiki();
    add("Plan", "todo");
    add("Pick name", "needs-input");
    const onAnswer = vi.fn(() => false);
    const navigate = vi.fn();
    render(<AgentBoard Tiddler={FakeTiddler} navigate={navigate} onAnswer={onAnswer} wiki={wiki} />);
    const answers = screen.getAllByRole("button", { name: "Answer" });
    expect(answers).toHaveLength(1);
    await userEvent.click(answers[0]);
    expect(onAnswer).toHaveBeenCalledWith("Pick name");
    expect(navigate).toHaveBeenCalledWith("Pick name");
  });

  it("groups task cards into Todo, Running, Needs input and Done columns", () => {
    const { wiki, add } = fakeWiki();
    add("Plan", "todo");
    add("Research", "running", { "agent-provider": "codex" });
    add("Pick name", "needs-input");
    add("Summary", "done", { "agent-result": "Wrote the summary." });
    add("Broken", "failed", { "agent-result": "Not logged in" });
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);

    const column = (name: string) => within(screen.getByRole("region", { name }));
    expect(column("Todo").getByText("Plan")).toBeTruthy();
    expect(column("Running").getByText("Research")).toBeTruthy();
    expect(column("Running").getByText("Codex")).toBeTruthy();
    expect(column("Needs input").getByText("Pick name")).toBeTruthy();
    expect(column("Done").getByText("Wrote the summary.")).toBeTruthy();
    expect(column("Done").getByText("Not logged in")).toBeTruthy();
  });

  it("re-renders when tiddlers change elsewhere, e.g. the coordinator starting a card", () => {
    const { wiki, add, fireChange } = fakeWiki();
    add("Plan", "todo");
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    add("Plan", "running");
    act(() => fireChange());
    expect(within(screen.getByRole("region", { name: "Running" })).getByText("Plan")).toBeTruthy();
  });

  it("adds a todo card with a brief and provider", async () => {
    const user = userEvent.setup();
    const { wiki, tiddlers } = fakeWiki();
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    await user.type(screen.getByPlaceholderText("Task title"), "Collect links");
    await user.type(screen.getByPlaceholderText("What should the agent do?"), "Find five links about TiddlyWiki");
    await user.click(screen.getByRole("button", { name: "Codex" }));
    await user.click(screen.getByRole("button", { name: "Add task" }));
    expect(tiddlers.get("Collect links")?.fields).toMatchObject({
      tags: AGENT_TASK_TAG,
      "agent-status": "todo",
      "agent-provider": "codex",
      text: "Find five links about TiddlyWiki",
    });
  });

  it.each(["Plain note", "$:/SiteTitle"])("does not write a task over %s", async (title) => {
    const user = userEvent.setup();
    const { wiki, tiddlers } = fakeWiki();
    wiki.addTiddler(new FakeTiddler({ title: "Plain note", tags: "work", text: "Mine" }));
    const before = tiddlers.get(title)?.fields;
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    await user.type(screen.getByPlaceholderText("Task title"), title);
    await user.click(screen.getByRole("button", { name: "Add task" }));
    expect(screen.getByRole("alert").textContent).toBe("A note with this title already exists");
    expect(tiddlers.get(title)?.fields).toEqual(before);
    await user.type(screen.getByPlaceholderText("Task title"), " 2");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers Start only on a subagent card that this session has not asked to run", async () => {
    const user = userEvent.setup();
    const { wiki, add } = fakeWiki();
    add("Imported", "todo");
    add("Mine", "todo", { "agent-owner": "Reading list" });
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    await user.type(screen.getByPlaceholderText("Task title"), "Typed here");
    await user.click(screen.getByRole("button", { name: "Add task" }));
    expect(screen.getAllByRole("button", { name: "Start" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(screen.getAllByText("Queued")).toHaveLength(2);
  });

  it("retries a failed card and opens a card's tiddler", async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    const { wiki, tiddlers, add } = fakeWiki();
    add("Broken", "failed");
    render(<AgentBoard Tiddler={FakeTiddler} navigate={navigate} wiki={wiki} />);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(tiddlers.get("Broken")?.fields["agent-status"]).toBe("todo");
    await user.click(screen.getByText("Broken"));
    expect(navigate).toHaveBeenCalledWith("Broken");
  });

  it("moves a card to another column from its menu", async () => {
    const user = userEvent.setup();
    const { wiki, tiddlers, add } = fakeWiki();
    add("Plan", "todo");
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    await user.click(screen.getByRole("button", { name: "Card actions for Plan" }));
    await user.click(await screen.findByRole("button", { name: "Move to Done" }));
    expect(tiddlers.get("Plan")?.fields["agent-status"]).toBe("done");
    expect(within(screen.getByRole("region", { name: "Done" })).getByText("Plan")).toBeTruthy();
  });

  it("moves a card with the keyboard, past Running, which only the coordinator sets", () => {
    const { wiki, tiddlers, add } = fakeWiki();
    add("Plan", "todo");
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    const card = screen.getByRole("listitem", { name: "Plan" });
    fireEvent.keyDown(card, { key: "ArrowRight", altKey: true });
    expect(tiddlers.get("Plan")?.fields["agent-status"]).toBe("needs-input");
    expect(document.activeElement).toBe(screen.getByRole("listitem", { name: "Plan" }));
  });

  it("keeps the hooks that themes and plugins use", () => {
    const { wiki, add } = fakeWiki();
    add("Plan", "needs-input");
    const { container } = render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    const part = (name: string) => container.querySelector(`[data-tiddly-part="${name}"]`);
    for (const column of ["todo", "running", "needs-input", "done"])
      expect(part(`board:column:${column}`)).toBeTruthy();
    expect(part("board:card")?.getAttribute("data-tiddly-status")).toBe("needs-input");
    expect(container.querySelector('[data-tiddly-anchor="board-columns"]')).toBeTruthy();
  });

  it("archives a card from its menu and hides it from the board", async () => {
    const user = userEvent.setup();
    const { wiki, tiddlers, add } = fakeWiki();
    add("Summary", "done");
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    await user.click(screen.getByRole("button", { name: "Card actions for Summary" }));
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    expect(tiddlers.get("Summary")?.fields["agent-archived"]).toBe("yes");
    expect(screen.queryByText("Summary")).toBeNull();
  });

  it("archives every Done card at once", async () => {
    const user = userEvent.setup();
    const { wiki, tiddlers, add } = fakeWiki();
    add("Summary", "done");
    add("Broken", "failed");
    add("Plan", "todo");
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    await user.click(screen.getByRole("button", { name: "Archive done" }));
    expect(tiddlers.get("Summary")?.fields["agent-archived"]).toBe("yes");
    expect(tiddlers.get("Broken")?.fields["agent-archived"]).toBe("yes");
    expect(tiddlers.get("Plan")?.fields["agent-archived"]).toBeUndefined();
  });

  it("shows a card's priority, labels and due date, and flags it overdue", () => {
    const { wiki, add } = fakeWiki();
    add("Plan", "todo", {
      "agent-priority": "high",
      "agent-labels": "research [[deep work]]",
      "agent-due": "2020-01-02",
    });
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    const card = within(screen.getByRole("listitem", { name: "Plan" }));
    expect(card.getByText("High")).toBeTruthy();
    expect(card.getByText("research")).toBeTruthy();
    expect(card.getByText("deep work")).toBeTruthy();
    expect(card.getByText("Overdue 2020-01-02")).toBeTruthy();
  });

  it("sorts cards in a column by priority, then due date", () => {
    const { wiki, add } = fakeWiki();
    add("Low one", "todo", { "agent-priority": "low" });
    add("Urgent later", "todo", { "agent-priority": "urgent", "agent-due": "2031-05-01" });
    add("Urgent sooner", "todo", { "agent-priority": "urgent", "agent-due": "2031-01-01" });
    add("No priority", "todo");
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    const titles = within(screen.getByRole("region", { name: "Todo" }))
      .getAllByRole("button", { name: /^(Low one|Urgent later|Urgent sooner|No priority)$/ })
      .map((button) => button.textContent);
    expect(titles).toEqual(["Urgent sooner", "Urgent later", "Low one", "No priority"]);
  });

  it("sets priority, labels and due date from the card menu", async () => {
    const user = userEvent.setup();
    const { wiki, tiddlers, add } = fakeWiki();
    add("Plan", "todo");
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    await user.click(screen.getByRole("button", { name: "Card actions for Plan" }));
    await user.click(await screen.findByRole("button", { name: "Urgent" }));
    await user.type(screen.getByRole("textbox", { name: "Labels" }), "research, deep work{Enter}");
    await user.type(screen.getByLabelText("Due date"), "2031-03-04");
    expect(tiddlers.get("Plan")?.fields).toMatchObject({
      "agent-priority": "urgent",
      "agent-labels": "research [[deep work]]",
      "agent-due": "2031-03-04",
    });
  });

  it("filters the board by label and by priority", async () => {
    const user = userEvent.setup();
    const { wiki, add } = fakeWiki();
    add("Plan", "todo", { "agent-labels": "research", "agent-priority": "high" });
    add("Ship", "done", { "agent-labels": "release", "agent-priority": "high" });
    add("Tidy", "todo", { "agent-labels": "research", "agent-priority": "low" });
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    await user.type(screen.getByPlaceholderText("Filter by label"), "research");
    expect(screen.queryByText("Ship")).toBeNull();
    expect(screen.getByText("Plan")).toBeTruthy();
    expect(screen.getByText("Tidy")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Filter High" }));
    expect(screen.getByText("Plan")).toBeTruthy();
    expect(screen.queryByText("Tidy")).toBeNull();
  });

  it("shows the chat that owns a card in place of the provider, and the cards a todo card waits on", () => {
    const { wiki, add } = fakeWiki();
    add("Outline", "running");
    add("Shortlist", "todo", { "agent-owner": "Reading list", "agent-needs": "Outline" });
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    const card = within(screen.getByRole("region", { name: "Todo" }));
    expect(card.getByLabelText("Owned by Reading list").textContent).toBe("Reading list");
    expect(card.queryByText("Claude")).toBeNull();
    expect(card.getByText("Waiting on Outline")).toBeTruthy();
  });

  it("opens a card's thread with each reply's author, oldest first", async () => {
    const { wiki, add } = fakeWiki();
    add("Shortlist", "running", { "agent-owner": "Reading list" });
    add("Quiet", "todo");
    addReply(wiki, FakeTiddler, { card: "Shortlist", author: "Orchestrator", text: "Any update?", at: new Date(2000) });
    addReply(wiki, FakeTiddler, { card: "Shortlist", author: "Reading list", text: "Started", at: new Date(1000) });
    render(<AgentBoard Tiddler={FakeTiddler} navigate={vi.fn()} wiki={wiki} />);
    expect(within(screen.getByRole("region", { name: "Todo" })).queryByRole("button", { name: /Thread/ })).toBeNull();
    const toggle = screen.getByRole("button", { name: "Thread (2)" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.setup().click(toggle);
    const thread = within(screen.getByRole("list", { name: "Thread for Shortlist" }));
    expect(thread.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Reading list: Started",
      "Orchestrator: Any update?",
    ]);
  });
});
