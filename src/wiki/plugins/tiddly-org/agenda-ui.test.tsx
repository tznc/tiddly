import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgendaPage } from "./agenda-ui";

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
  render(<AgendaPage navigate={() => {}} />);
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
});
