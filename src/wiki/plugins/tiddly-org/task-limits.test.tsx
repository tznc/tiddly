import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TodayTile } from "./today-tile";
import { AgendaTab } from "./todo-board-ui";
import { toFloating } from "./todo-actions";

let count = 0;
const listeners: ((changes: object) => void)[] = [];
const filterTiddlers = vi.fn<(filter: string) => string[]>();
const invokeHook = vi.fn<(name: string, event: { navigateTo: string }) => { navigateTo: string }>((_, event) => event);

beforeEach(() => {
  listeners.length = 0;
  filterTiddlers.mockImplementation((filter) =>
    filter.includes("text/x-org") ? [] : Array.from({ length: count }, (_, i) => `Task ${i + 10}`),
  );
  vi.stubGlobal("$tw", {
    hooks: { invokeHook },
    wiki: {
      filterTiddlers,
      getTiddler: () => ({ fields: { todo: "TODO", scheduled: toFloating(new Date()).slice(0, 10) } }),
      getTiddlerText: () => undefined,
      addEventListener: (_type: string, fn: (changes: object) => void) => void listeners.push(fn),
      removeEventListener: () => {},
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const change = (...titles: string[]) =>
  act(() => listeners.forEach((fn) => fn(Object.fromEntries(titles.map((t) => [t, {}])))));

describe("the Today tile with many tasks", () => {
  it("shows ten rows and opens the Agenda for the rest", () => {
    count = 25;
    render(<TodayTile navigate={() => {}} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "and 15 more" }));
    expect(invokeHook).toHaveBeenCalledWith("th-navigating", {
      navigateTo: "$:/plugins/tiddly-app-org/ui/CalendarAgenda",
    });
  });

  it("has nothing more to open for ten tasks", () => {
    count = 10;
    render(<TodayTile navigate={() => {}} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  });
});

describe("changes to temporary and state tiddlers", () => {
  it("do not read the tasks again", () => {
    count = 1;
    render(<AgendaTab navigate={() => {}} />);
    filterTiddlers.mockClear();
    change("$:/temp/search", "$:/state/popup");
    expect(filterTiddlers).not.toHaveBeenCalled();
    change("$:/state/popup", "Task 10");
    expect(filterTiddlers).toHaveBeenCalled();
  });
});
