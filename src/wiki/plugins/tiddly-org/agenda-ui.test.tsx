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
