import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgItem } from "../../../lib/types";
import { NOTICE_EVENT, type Notice } from "../lib/notice";
import { AgendaPage } from "./agenda-ui";
import { TodayTile } from "./today-tile";
import { TodoBoard } from "./todo-board-ui";
import { toFloating } from "./todo-actions";

declare const $tw: { wiki: object };

const today = toFloating(new Date()).slice(0, 10);

const heading = (name: string, over: Partial<OrgItem> = {}): OrgItem => ({
  file: "Home",
  path: ["Bills", name],
  start: 10,
  end: 20,
  level: 2,
  todo: "TODO",
  done: false,
  priority: null,
  scheduled: null,
  deadline: today,
  closed: null,
  tags: [],
  id: null,
  ...over,
});

let notes: Record<string, Record<string, string>>;
let listeners: ((changes: object) => void)[];
let draft: string | undefined;
const sync = vi.fn();
const orgItems = vi.fn();
const update = vi.fn();

const change = (title: string) => act(() => listeners.forEach((fn) => fn({ [title]: { modified: true } })));

beforeEach(() => {
  notes = { Home: { type: "text/x-org" }, Plain: {} };
  listeners = [];
  draft = undefined;
  sync.mockReset();
  update.mockReset().mockResolvedValue({});
  orgItems.mockReset().mockResolvedValue([heading("Pay the water")]);
  vi.stubGlobal("$tw", {
    wiki: {
      filterTiddlers: (filter: string) =>
        filter.includes("text/x-org") ? Object.keys(notes).filter((t) => notes[t].type === "text/x-org") : [],
      getTiddler: (title: string) => notes[title] && { fields: notes[title] },
      getTiddlerText: () => undefined,
      findDraft: () => draft,
      addEventListener: (_: string, fn: (changes: object) => void) => listeners.push(fn),
      removeEventListener: (_: string, fn: (changes: object) => void) => {
        listeners = listeners.filter((other) => other !== fn);
      },
    },
    syncer: { isDirty: () => false, syncFromServer: sync },
  });
  window.__TW_TAURI_BRIDGE__ = {
    org_items: orgItems,
    org_item_update: update,
    tw_get_tiddler: async () => ({
      text: "#+TODO: TODO WAIT | DONE\n* Bills\n** TODO Pay the water\n",
    }),
  } as unknown as Window["__TW_TAURI_BRIDGE__"];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.__TW_TAURI_BRIDGE__;
});

describe("headings of .org notes", () => {
  it("lists them in the Agenda and the Today tile, without done ones, and opens the note", async () => {
    orgItems.mockResolvedValue([heading("Pay the water"), heading("Old bill", { done: true })]);
    const navigate = vi.fn();
    render(<AgendaPage navigate={navigate} />);
    fireEvent.click(await screen.findByRole("button", { name: /Pay the water/ }));
    expect(navigate).toHaveBeenCalledWith("Home");
    expect(screen.queryByText("Old bill")).toBeNull();
    cleanup();
    render(<TodayTile navigate={navigate} />);
    expect(await screen.findByRole("button", { name: /Pay the water/ })).toBeTruthy();
  });

  it("writes the next state of the file's own keywords to the file", async () => {
    render(<AgendaPage navigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "TODO" }));
    await waitFor(() => expect(sync).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        file: "Home",
        start: 10,
        heading: "Pay the water",
        todo: "WAIT",
      }),
    );
  });

  it("offers Undo for a finished heading, unless the file changed since", async () => {
    const before = "* TODO Pay the water\n";
    const after = "* DONE Pay the water\n";
    let file = before;
    const put = vi.fn(async (_title: string, fields: Record<string, string>) => void (file = fields.text));
    Object.assign(window.__TW_TAURI_BRIDGE__!, {
      tw_get_tiddler: async () => ({ title: "Home", text: file }),
      tw_put_tiddler: put,
    });
    update.mockImplementation(async () => {
      file = after;
      return heading("Pay the water", { todo: "DONE", done: true });
    });
    const notices: Notice[] = [];
    const heard = (event: Event) => notices.push((event as CustomEvent<Notice>).detail);
    window.addEventListener(NOTICE_EVENT, heard);
    render(<AgendaPage navigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "TODO" }));
    await waitFor(() => expect(notices).toHaveLength(1));
    expect(notices[0]).toMatchObject({ text: "Marked done", action: { label: "Undo" } });

    file = `${after}typed since\n`;
    await act(async () => notices[0].action!.run());
    expect(put).not.toHaveBeenCalled();
    expect(notices[1].text).toBe("“Home” has changed since, so nothing was undone.");

    file = after;
    await act(async () => notices[0].action!.run());
    await waitFor(() => expect(file).toBe(before));
    window.removeEventListener(NOTICE_EVENT, heard);
  });

  it("names the next date of a repeating heading, not its fixed deadline", async () => {
    const dates = { scheduled: `${today} +1w`, deadline: today };
    orgItems.mockResolvedValue([heading("Water plants", dates)]);
    update.mockResolvedValue(heading("Water plants", { ...dates, scheduled: "2099-01-05 +1w" }));
    window.__TW_TAURI_BRIDGE__!.tw_get_tiddler = async () => ({ text: "* TODO Water plants\n" });
    const heard = vi.fn((event: Event) => (event as CustomEvent<Notice>).detail.text);
    window.addEventListener(NOTICE_EVENT, heard);
    render(<AgendaPage navigate={vi.fn()} />);
    fireEvent.click((await screen.findAllByRole("button", { name: "TODO" }))[0]);
    await waitFor(() => expect(heard).toHaveBeenCalled());
    expect(heard.mock.results[0].value).toMatch(/^Done\. Next: .*2099/);
    window.removeEventListener(NOTICE_EVENT, heard);
  });

  it("does not write while the note is being edited", async () => {
    draft = "Draft of 'Home'";
    render(<AgendaPage navigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "TODO" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Finish editing");
    expect(update).not.toHaveBeenCalled();
  });

  it("reads the files again only when an .org note changes, also after a rebuild", async () => {
    render(<AgendaPage navigate={vi.fn()} />);
    await screen.findByRole("button", { name: /Pay the water/ });
    change("Plain");
    cleanup();
    render(<AgendaPage navigate={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Pay the water/ })).toBeTruthy();
    change("Home");
    await waitFor(() => expect(orgItems).toHaveBeenCalledTimes(2));
  });
});

describe("headings of .org notes on the Board", () => {
  const column = (name: string) => screen.getByRole("region", { name });
  const drag = (card: HTMLElement, to: string) => {
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type) ?? "",
    };
    fireEvent.dragStart(card.closest("[draggable]")!, { dataTransfer });
    fireEvent.drop(column(to), { dataTransfer });
  };

  it("lists each TODO heading in its keyword's column, by priority, and opens the note", async () => {
    orgItems.mockResolvedValue([
      heading("Water", { start: 1 }),
      heading("Bank", { start: 2, priority: "A" }),
      heading("Rent", { start: 3, todo: "PAID", done: true }),
      heading("Just a section", { start: 4, todo: null }),
    ]);
    const navigate = vi.fn();
    render(<TodoBoard navigate={navigate} />);
    await screen.findByRole("button", { name: /Water/ });
    const names = within(column("TODO")).getAllByRole("button");
    expect(names.map((b) => b.getAttribute("title"))).toEqual(["Home: Bills / Bank", "Home: Bills / Water"]);
    expect(within(column("PAID")).getByText("Rent").className).toContain("line-through");
    expect(screen.queryByText("Just a section")).toBeNull();
    fireEvent.click(names[1]);
    expect(navigate).toHaveBeenCalledWith("Home");
  });

  it("writes the column a card is dropped on to the file", async () => {
    render(<TodoBoard navigate={vi.fn()} />);
    drag(await screen.findByRole("button", { name: /Pay the water/ }), "WAIT");
    await waitFor(() => expect(sync).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        file: "Home",
        start: 10,
        heading: "Pay the water",
        todo: "WAIT",
      }),
    );
  });

  it("does not give a note a state that only a file has", async () => {
    notes.Milk = { todo: "TODO" };
    const addTiddler = vi.fn();
    const wiki = $tw.wiki as unknown as Record<string, unknown>;
    wiki.filterTiddlers = (filter: string) => (filter.includes("has[todo]") ? ["Milk"] : ["Home"]);
    wiki.addTiddler = addTiddler;
    Object.assign($tw, { Tiddler: class {}, rootWidget: { dispatchEvent: vi.fn() } });
    orgItems.mockResolvedValue([heading("Pay the water", { todo: "PAID", done: true })]);
    render(<TodoBoard navigate={vi.fn()} />);
    await screen.findByRole("button", { name: /Pay the water/ });
    drag(screen.getByRole("button", { name: "Milk" }), "PAID");
    expect(screen.getByRole("alert").textContent).toBe("The wiki has no PAID state.");
    expect(addTiddler).not.toHaveBeenCalled();
    drag(screen.getByRole("button", { name: "Milk" }), "DONE");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(addTiddler).toHaveBeenCalledTimes(1);
  });

  it("does not write a state the file does not have", async () => {
    render(<TodoBoard navigate={vi.fn()} />);
    drag(await screen.findByRole("button", { name: /Pay the water/ }), "NEXT");
    expect((await screen.findByRole("alert")).textContent).toBe("“Home” has no NEXT state.");
    expect(update).not.toHaveBeenCalled();
  });
});

describe("two quick changes of one heading", () => {
  it("writes once, also from two views, until the newest load of the list ends", async () => {
    let loaded!: (headings: OrgItem[]) => void;
    render(
      <>
        <AgendaPage navigate={vi.fn()} />
        <TodayTile navigate={vi.fn()} />
      </>,
    );
    await waitFor(() => expect(screen.getAllByRole("button", { name: "TODO" })).toHaveLength(2));
    const [agenda, tile] = screen.getAllByRole("button", { name: "TODO" });
    orgItems.mockImplementationOnce(() => new Promise<OrgItem[]>((resolve) => (loaded = resolve)));
    fireEvent.click(agenda);
    fireEvent.click(tile);
    await waitFor(() => expect(orgItems).toHaveBeenCalledTimes(2));
    let reloaded!: (headings: OrgItem[]) => void;
    orgItems.mockImplementationOnce(() => new Promise<OrgItem[]>((resolve) => (reloaded = resolve)));
    change("Home");
    await waitFor(() => expect(orgItems).toHaveBeenCalledTimes(3));
    await act(async () => loaded([heading("Pay the water")]));
    await act(async () => fireEvent.click(agenda));
    expect(update).toHaveBeenCalledTimes(1);
    await act(async () => reloaded([heading("Pay the water")]));
    fireEvent.click(agenda);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  });
});
