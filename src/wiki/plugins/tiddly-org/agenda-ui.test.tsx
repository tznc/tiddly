import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TodayTile } from "./today-tile";
import { AgendaTab } from "./todo-board-ui";

const headingsRequested = () => new Promise((resolve) => setTimeout(resolve));

declare const $tw: { wiki: object };

const scrolled = vi.fn<(el: Element) => void>();
let todayBottom = 0;

beforeEach(() => {
  vi.stubGlobal("$tw", {
    wiki: {
      filterTiddlers: () => [],
      getTiddler: () => undefined,
      getTiddlerText: () => undefined,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this);
    todayBottom = 40;
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, todayBottom - 40, 0, 40),
  );
});

afterEach(() => {
  cleanup();
  scrolled.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const today = () => screen.getByRole("heading", { name: /^Today/ }).closest("section");
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const open = (bottom: number) => {
  todayBottom = bottom;
  render(<AgendaTab navigate={() => {}} />);
};

describe("AgendaPage and today", () => {
  it("scrolls to today when it opens below the window", () => {
    open(window.innerHeight + 300);
    expect(scrolled.mock.calls).toEqual([[today()]]);
  });

  it("stays at the top when today is in the window", () => {
    open(200);
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("scrolls to today each time Today is pressed", () => {
    open(200);
    press("Today");
    press("Today");
    expect(scrolled.mock.calls).toEqual([[today()], [today()]]);
  });

  it("brings today back from another week", () => {
    open(200);
    press("Previous");
    press("Previous");
    expect(screen.queryByRole("heading", { name: /^Today/ })).toBeNull();
    press("Today");
    expect(scrolled.mock.calls).toEqual([[today()]]);
  });

  describe("with headings of .org files, which load after it opens", () => {
    let publish: () => Promise<void>;
    let change: () => Promise<void>;
    beforeEach(() => {
      const listeners: ((changes: object) => void)[] = [];
      vi.stubGlobal("$tw", {
        wiki: {
          ...$tw.wiki,
          filterTiddlers: (filter: string) => (filter.includes("text/x-org") ? ["Work"] : []),
          addEventListener: (_type: string, fn: (changes: object) => void) => void listeners.push(fn),
        },
      });
      let answer = (_: never[]) => {};
      vi.stubGlobal("__TW_TAURI_BRIDGE__", { org_items: () => new Promise((resolve) => (answer = resolve)) });
      publish = () =>
        act(async () => {
          await headingsRequested();
          answer([]);
        });
      change = async () => {
        await act(async () => listeners.forEach((fn) => fn({ Work: {} })));
        await publish();
      };
    });

    it("scrolls once when they push today below the window", async () => {
      open(200);
      todayBottom = window.innerHeight + 300;
      await publish();
      expect(scrolled.mock.calls).toEqual([[today()]]);
      todayBottom = window.innerHeight + 300;
      await change();
      expect(scrolled).toHaveBeenCalledTimes(1);
    });

    it.each(["wheel", "touchMove", "pointerDown", "keyDown"] as const)("stays after a %s", async (event) => {
      open(200);
      todayBottom = window.innerHeight + 300;
      fireEvent[event](today()!);
      await publish();
      expect(scrolled).not.toHaveBeenCalled();
    });
  });
});

const SUNDAY_NIGHT = new Date(2026, 11, 27, 23, 59);

describe("over midnight", () => {
  const headings = () => screen.getAllByRole("heading").map((h) => h.textContent);
  const day = (date: number) =>
    new Date(2026, 11, date, 12).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
  const midnight = () => act(() => void vi.advanceTimersByTime(2 * 60_000));
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(SUNDAY_NIGHT);
  });
  afterEach(() => void vi.useRealTimers());

  it("moves the current week along", () => {
    open(200);
    midnight();
    expect(headings()[0]).toBe(`Today · ${day(28)}`);
  });

  it("moves the current day along, night after night", () => {
    open(200);
    press("Day");
    midnight();
    act(() => void vi.advanceTimersByTime(24 * 3_600_000));
    expect(headings()).toEqual([`Today · ${day(29)}`]);
  });

  it("leaves a day the user paged to", () => {
    open(200);
    press("Day");
    press("Previous");
    midnight();
    expect(headings()).toEqual([day(26)]);
  });

  it.each([
    ["the window gets focus", () => fireEvent.focus(window)],
    ["the window becomes visible", () => fireEvent(document, new Event("visibilitychange"))],
  ])("looks at the date again when %s", (_, wake) => {
    open(200);
    vi.setSystemTime(new Date(2026, 11, 29, 8));
    act(() => void wake());
    expect(headings()[1]).toBe(`Today · ${day(29)}`);
  });

  it("renders the Today tile for the new day", () => {
    vi.stubGlobal("$tw", {
      wiki: {
        ...$tw.wiki,
        filterTiddlers: (filter: string) => (filter.includes("scheduled") ? ["Call"] : []),
        getTiddler: () => ({ fields: { scheduled: "2026-12-28" } }),
      },
    });
    render(<TodayTile navigate={() => {}} />);
    expect(screen.queryByText("Call")).toBeNull();
    midnight();
    expect(screen.getByText("Call")).toBeTruthy();
  });

  it("leaves no timer behind", () => {
    open(200);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a look at the Board", () => {
  it("keeps the day or week the Agenda was on", () => {
    open(200);
    press("Day");
    press("Next");
    press("Next");
    const before = screen.getByRole("heading").textContent;
    press("Board");
    press("Agenda");
    expect(screen.getByRole("heading").textContent).toBe(before);
  });
});

describe("the dates shown", () => {
  const range = (from: Date, to: Date) =>
    new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
      .formatRange(from, to)
      .replace(/\s+/g, " ");
  const utc = (year: number, month: number, date: number) => new Date(Date.UTC(year, month, date, 12));
  const shows = (text: string) => screen.getByText((content) => content === text);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(SUNDAY_NIGHT);
  });
  afterEach(() => void vi.useRealTimers());

  it("names the week with its year, across a year end too", () => {
    open(200);
    expect(shows(range(utc(2026, 11, 21), utc(2026, 11, 27)))).toBeTruthy();
    press("Next");
    expect(shows(range(utc(2026, 11, 28), utc(2027, 0, 3)))).toBeTruthy();
  });

  it("names the day with its year", () => {
    open(200);
    press("Day");
    press("Next");
    expect(shows(range(utc(2026, 11, 28), utc(2026, 11, 28)))).toBeTruthy();
  });
});

describe("with nothing to show", () => {
  const schedule = "To add a task, open a note and choose Schedule… or Set deadline… in the command menu (Cmd/Ctrl+K).";
  const state = "To add a task, open a note and choose Set task state… in the command menu (Cmd/Ctrl+K).";
  const tile = () => render(<TodayTile navigate={() => {}} />);
  const dated = (date: string) =>
    vi.stubGlobal("$tw", {
      wiki: {
        ...$tw.wiki,
        filterTiddlers: (filter: string) => (filter.includes("scheduled") ? ["Call"] : []),
        getTiddler: () => ({ fields: { scheduled: date } }),
      },
    });

  it("says how to add a task when no note or heading has a date", () => {
    open(200);
    expect(screen.getByText(schedule)).toBeTruthy();
  });

  it("says how to add a task when no .org heading has a date", async () => {
    vi.stubGlobal("$tw", {
      wiki: { ...$tw.wiki, filterTiddlers: (filter: string) => (filter.includes("text/x-org") ? ["Work"] : []) },
    });
    vi.stubGlobal("__TW_TAURI_BRIDGE__", {
      org_items: async () => [{ file: "Work", start: 0, path: ["Idea"], done: false }],
    });
    open(200);
    await act(headingsRequested);
    expect(screen.getByText(schedule)).toBeTruthy();
  });

  it.each([
    ["Week", "Nothing in this week."],
    ["Day", "Nothing on this day."],
  ])("says only that the %s is empty when a task has a date outside it", (span, text) => {
    dated("2000-01-01");
    open(200);
    press(span);
    press("Next");
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText(/To add a task/)).toBeNull();
  });

  it("says how to set a task state on an empty Board", () => {
    open(200);
    press("Board");
    expect(screen.getByText(state)).toBeTruthy();
  });

  it("says nothing of it on a Board with a task", () => {
    vi.stubGlobal("$tw", {
      wiki: {
        ...$tw.wiki,
        filterTiddlers: (filter: string) => (filter.includes("todo") ? ["Call"] : []),
        getTiddler: () => ({ fields: { todo: "TODO" } }),
      },
    });
    open(200);
    press("Board");
    expect(screen.queryByText(/To add a task/)).toBeNull();
  });

  it("says how to add a task on the Today tile too", () => {
    tile();
    expect(screen.getByText(`Nothing on today's agenda. ${schedule}`)).toBeTruthy();
  });

  it("keeps the Today tile short when there are tasks", () => {
    dated("2999-01-01");
    tile();
    expect(screen.getByText("Nothing on today's agenda.")).toBeTruthy();
  });

  it.each([
    ["Agenda", () => open(200)],
    ["Board", () => (open(200), press("Board"))],
    ["Today tile", tile],
  ])("waits for the .org headings before the %s says so", async (_, show) => {
    vi.stubGlobal("$tw", {
      wiki: { ...$tw.wiki, filterTiddlers: (filter: string) => (filter.includes("text/x-org") ? ["Work"] : []) },
    });
    let answer = (_: never[]) => {};
    vi.stubGlobal("__TW_TAURI_BRIDGE__", { org_items: () => new Promise((resolve) => (answer = resolve)) });
    show();
    expect(screen.queryByText(/To add a task|Nothing/)).toBeNull();
    await act(async () => {
      await headingsRequested();
      answer([]);
    });
    expect(screen.getByText(/To add a task/)).toBeTruthy();
  });
});
