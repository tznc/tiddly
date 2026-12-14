import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentBoard } from "./board";
import type { BoardWiki } from "./coordinator";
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
    filterTiddlers: () =>
      [...tiddlers.values()].filter((t) => String(t.fields.tags ?? "").includes(AGENT_TASK_TAG)).map((t) => String(t.fields.title)),
  };
  const add = (title: string, status: string, extra: Record<string, unknown> = {}) =>
    wiki.addTiddler(new FakeTiddler({ title, tags: AGENT_TASK_TAG, "agent-status": status, text: `Brief ${title}`, ...extra }));
  return { wiki, tiddlers, add, fireChange: () => listeners.forEach((listener) => listener({})) };
};

afterEach(() => cleanup());

describe("AgentBoard", () => {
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
});
