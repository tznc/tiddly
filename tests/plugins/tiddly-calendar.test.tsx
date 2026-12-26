import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { anchorTag } from "../../src/wiki/plugins/anchors";
import { TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("calendar views anchor", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("adds a tab per tagged tiddler, named by its caption, next to Events", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Probe view", {
      tags: `[[${anchorTag("calendar-views")}]]`,
      caption: "Probe",
      text: '<span class="probe">probe content</span>',
    });
    await waitForTiddlerSynced(iframeWin, "Probe view");

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    const tabs = await waitFor(() => {
      const el = iframeDoc.querySelector('[data-tiddly-part="calendar:tabs"]');
      if (!el) throw new Error("no tabs");
      return el;
    });
    const captions = [...tabs.querySelectorAll("button")].map((b) => b.textContent);
    expect(captions[0]).toBe("Events");
    expect(captions).toContain("Probe");
    expect(iframeDoc.querySelector(".probe")).toBeNull();

    await user.click(await iframeQueries.findByText("Probe", { selector: "button" }));
    await waitFor(() => expect(iframeDoc.querySelector(".probe")?.textContent).toBe("probe content"));
    expect(iframeQueries.queryByText(/No events yet/)).toBeNull();
    expect(iframeDoc.querySelectorAll('[data-tiddly-part="calendar:view"]')).toHaveLength(1);

    await user.click(await iframeQueries.findByText("Events", { selector: "button" }));
    await iframeQueries.findByText(/No events yet/);
    expect(iframeDoc.querySelector(".probe")).toBeNull();
  }, 30000);
});

describe("calendar event dates", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("shows the end date of a several-day event and moves it with the start date", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Conference", {
      tags: "CalendarEvent",
      "calendar-start": "2026-09-10",
      "calendar-end": "2026-09-13",
      "calendar-all-day": "yes",
    });
    await waitForTiddlerSynced(iframeWin, "Conference");

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(await iframeQueries.findByText("Conference", { selector: "button" }));
    const ends = await iframeQueries.findByRole("button", { name: /^Ends/ });
    expect(ends.textContent).toBe("Sat, Sep 12, 2026");

    await user.click(iframeQueries.getByRole("button", { name: /^Starts/ }));
    await user.click(await iframeQueries.findByRole("button", { name: /September 17, 2026/ }));
    expect(ends.textContent).toBe("Sat, Sep 19, 2026");

    await user.click(await iframeQueries.findByText("Save", { selector: "button" }));
    const fields = () =>
      (
        iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields: Record<string, unknown> } } } }
      ).$tw.wiki.getTiddler("Conference").fields;
    await waitFor(() =>
      expect(fields()).toMatchObject({ "calendar-start": "2026-09-17", "calendar-end": "2026-09-20" }),
    );
  }, 30000);
});

describe("calendar reminders", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const STORE = "$:/plugins/tiddly-reminders/Store";
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

  it("does not save a weekly reminder until a day is picked", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(await iframeQueries.findByText("New reminder", { selector: "button" }));
    await user.type(await iframeQueries.findByPlaceholderText("Remind me to…"), "Stretch");
    await user.click(await iframeQueries.findByText("Days of week", { selector: "button" }));
    const today = await iframeQueries.findByLabelText(`Toggle day ${new Date().getDay()}`);
    const save = await iframeQueries.findByText("Save", { selector: "button" });
    expect(iframeQueries.queryByText("Pick at least one day.")).toBeNull();

    await user.click(today);
    await iframeQueries.findByText("Pick at least one day.");
    expect(save.closest("button")?.disabled).toBe(true);

    await user.click(today);
    expect(iframeQueries.queryByText("Pick at least one day.")).toBeNull();
    expect(save.closest("button")?.disabled).toBe(false);
  }, 30000);

  it("keeps the date and time when the repeat type changes", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    const field = (type: string) => iframeDoc.querySelector(`input[type="${type}"]`) as HTMLInputElement;
    const tab = async (name: string) => user.click(await iframeQueries.findByText(name, { selector: "button" }));

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    const opensOn = new Date(Date.now() + 60 * 60 * 1000);
    await user.click(await iframeQueries.findByText("New reminder", { selector: "button" }));
    await user.type(await iframeQueries.findByPlaceholderText("Remind me to…"), "Stretch");
    await user.click(await iframeQueries.findByRole("button", { name: /^Date/ }));
    await user.click(await iframeQueries.findByRole("button", { name: /next month/i }));
    await user.click(await iframeQueries.findByRole("button", { name: /\b20, \d{4}$/ }));
    await user.clear(field("time"));
    await user.type(field("time"), "14:35");
    const at = (hours: number, minutes: number) =>
      new Date(opensOn.getFullYear(), opensOn.getMonth() + 1, 20, hours, minutes).toISOString();

    await tab("Recurring");
    expect((await iframeQueries.findByRole("button", { name: /^Starting/ })).textContent).toContain(" 20, ");
    expect(field("time").value).toBe("14:35");
    await tab("Days of week");
    expect(field("time").value).toBe("14:35");
    await user.clear(field("time"));
    await user.type(field("time"), "16:10");
    await tab("Once");
    expect((await iframeQueries.findByRole("button", { name: /^Date/ })).textContent).toContain(" 20, ");
    expect(field("time").value).toBe("16:10");
    await tab("Recurring");
    await tab("Save");

    const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddlerText(t: string): string } } }).$tw;
    await waitFor(() => expect(tw.wiki.getTiddlerText(STORE)).toContain(at(16, 10)));
  }, 30000);

  it("moves a weekly time that already passed to the next selected day", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    const field = (type: string) => iframeDoc.querySelector(`input[type="${type}"]`) as HTMLInputElement;
    const tab = async (name: string) => user.click(await iframeQueries.findByText(name, { selector: "button" }));
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const date = async () => iframeQueries.findByRole("button", { name: /^Date/ });

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(await iframeQueries.findByText("New reminder", { selector: "button" }));
    await user.click(await date());
    await user.click(await iframeQueries.findByRole("button", { name: /previous month/i }));
    await user.click(await iframeQueries.findByRole("button", { name: /\b20, \d{4}$/ }));
    expect((await date()).textContent).toContain(" 20, ");
    await tab("Days of week");
    await user.click(await iframeQueries.findByLabelText(`Toggle day ${tomorrow.getDay()}`));
    await user.clear(field("time"));
    await user.type(field("time"), "00:00");
    await tab("Once");

    expect((await date()).textContent).toBe(
      tomorrow.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }),
    );
    expect(field("time").value).toBe("00:00");
  }, 30000);

  it("cannot save a reminder due now after the weekly time is cleared", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    const field = (type: string) => iframeDoc.querySelector(`input[type="${type}"]`) as HTMLInputElement;
    const tab = async (name: string) => user.click(await iframeQueries.findByText(name, { selector: "button" }));

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(await iframeQueries.findByText("New reminder", { selector: "button" }));
    await user.type(await iframeQueries.findByPlaceholderText("Remind me to…"), "Stretch");
    await tab("Days of week");
    await user.clear(field("time"));
    await tab("Once");

    await iframeQueries.findByText("Pick a date and time");
    expect(field("time").value).toBe("");
    expect((await iframeQueries.findByText("Save", { selector: "button" })).closest("button")?.disabled).toBe(true);
    await tab("Recurring");
    expect((await iframeQueries.findByText("Save", { selector: "button" })).closest("button")?.disabled).toBe(true);
  }, 30000);

  it("shows reminders on their due day, and creates, edits and completes them in place", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    const items = {
      soon: {
        id: "soon",
        text: "Water plants",
        schedule: { type: "once", at: inHours(48) },
        createdAt: inHours(-1),
        done: false,
      },
      late: {
        id: "late",
        text: "Pay invoice",
        schedule: { type: "once", at: inHours(-72) },
        createdAt: inHours(-96),
        done: false,
      },
    };
    await twPutTiddler(STORE, {
      type: "application/json",
      text: JSON.stringify({ version: 1, items }),
    });
    await waitForTiddlerSynced(iframeWin, STORE);

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    const reminderCards = () => [...iframeDoc.querySelectorAll('[data-tiddly-part="calendar:reminder"]')];
    await waitFor(() =>
      expect(reminderCards().map((c) => c.textContent)).toEqual([
        expect.stringContaining("Pay invoice"),
        expect.stringContaining("Water plants"),
      ]),
    );
    expect(reminderCards()[0].textContent).toContain("Overdue");
    const dueDay = new Date(items.late.schedule.at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    expect(reminderCards()[0].textContent).toContain(dueDay);
    expect(reminderCards()[0].closest("[data-day]")?.querySelector("div")?.textContent).toBe("Today");

    await user.click(await iframeQueries.findByText("New reminder", { selector: "button" }));
    await user.type(await iframeQueries.findByPlaceholderText("Remind me to…"), "Book dentist");
    await user.click(await iframeQueries.findByText("Save", { selector: "button" }));
    await waitFor(() => expect(reminderCards().some((c) => c.textContent?.includes("Book dentist"))).toBe(true));

    await user.click(await iframeQueries.findByText("Water plants", { selector: "button" }));
    const input = await iframeQueries.findByDisplayValue("Water plants");
    await user.clear(input);
    await user.type(input, "Water ferns");
    await user.click(await iframeQueries.findByText("Save", { selector: "button" }));
    await waitFor(() => expect(reminderCards().some((c) => c.textContent?.includes("Water ferns"))).toBe(true));

    const late = reminderCards().find((c) => c.textContent?.includes("Pay invoice"))!;
    await user.click(late.querySelector('input[type="checkbox"]')!);
    await waitFor(() => {
      const store = JSON.parse(
        (
          iframeWin as unknown as {
            $tw: { wiki: { getTiddlerText(t: string): string } };
          }
        ).$tw.wiki.getTiddlerText(STORE),
      );
      expect(store.items.late.done).toBe(true);
    });
    const done = reminderCards().find((c) => c.textContent?.includes("Pay invoice"))!;
    expect(done.querySelector(".line-through")).toBeTruthy();
    expect(done.textContent).toContain(dueDay);
  }, 30000);

  it("brings a completed reminder back when it is rescheduled", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    const paid = {
      id: "paid",
      text: "Pay invoice",
      schedule: { type: "once", at: inHours(-2) },
      createdAt: inHours(-96),
      done: true,
      doneAt: inHours(0),
    };
    await twPutTiddler(STORE, {
      type: "application/json",
      text: JSON.stringify({ version: 1, items: { paid } }),
    });
    await waitForTiddlerSynced(iframeWin, STORE);

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(await iframeQueries.findByText("Pay invoice", { selector: "button" }));
    await user.click(await iframeQueries.findByText("Next week", { selector: "button" }));
    await user.click(await iframeQueries.findByText("Save", { selector: "button" }));

    const card = await iframeQueries.findByText("Pay invoice", { selector: "button" });
    expect(card.className).not.toContain("line-through");
    const cards = iframeDoc.querySelectorAll('[data-tiddly-part="calendar:reminder"]');
    expect(cards).toHaveLength(1);
    expect(cards[0].closest("[data-day]")?.querySelector("div")?.textContent).not.toBe("Today");
  }, 30000);

  it("leaves reminders out while the Reminders plugin is off", async () => {
    render(<App />);
    wiki = new TestWiki();
    const off = encodeURIComponent(JSON.stringify(["$:/plugins/tiddly-reminders"]));
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open({ search: `?disabledPlugins=${off}` });
    const plants = {
      id: "plants",
      text: "Water plants",
      schedule: { type: "once", at: inHours(48) },
      createdAt: inHours(-1),
      done: false,
    };
    await twPutTiddler(STORE, { type: "application/json", text: JSON.stringify({ version: 1, items: { plants } }) });
    await waitForTiddlerSynced(iframeWin, STORE);

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await iframeQueries.findByText("New event", { selector: "button" });
    expect(iframeQueries.queryByText("New reminder", { selector: "button" })).toBeNull();
    expect(iframeDoc.querySelector('[data-tiddly-part="calendar:reminder"]')).toBeNull();
  }, 30000);

  it("still opens when a reminder has an unreadable date", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    const open = { createdAt: inHours(-1), done: false };
    const items = {
      bad: { ...open, id: "bad", text: "Call Sam", schedule: { type: "once", at: "next tuesday" } },
      good: { ...open, id: "good", text: "Water plants", schedule: { type: "once", at: inHours(48) } },
    };
    await twPutTiddler(STORE, { type: "application/json", text: JSON.stringify({ version: 1, items }) });
    await waitForTiddlerSynced(iframeWin, STORE);

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await iframeQueries.findByText("Water plants", { selector: "button" });
    const unscheduled = iframeDoc.querySelector('[data-tiddly-part="calendar:reminder"]');
    expect(unscheduled?.textContent).toContain("Call Sam");
    expect(unscheduled?.textContent).toContain("Unscheduled");
  }, 30000);
});

describe("reminders inside the calendar", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWithOverdueReminder = async (search = "") => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open({ search });
    const overdue = {
      id: "late",
      text: "Pay invoice",
      schedule: { type: "once", at: new Date(Date.now() - 72 * 3_600_000).toISOString() },
      createdAt: new Date(Date.now() - 96 * 3_600_000).toISOString(),
      done: false,
    };
    const store = "$:/plugins/tiddly-reminders/Store";
    await twPutTiddler(store, {
      type: "application/json",
      text: JSON.stringify({ version: 1, items: { late: overdue } }),
    });
    await waitForTiddlerSynced(session.iframeWin, store);
    return session;
  };

  it("drops the Reminders sidebar entry, badges Calendar instead, and keeps the list as a calendar tab", async () => {
    const { iframeDoc, iframeQueries, user } = await openWithOverdueReminder();

    const calendarItem = await waitFor(() => {
      const el = iframeDoc.querySelector('[data-tiddly-part="sidebar:calendar"]');
      if (!el) throw new Error("no calendar item");
      return el;
    });
    await waitFor(() => expect(calendarItem.textContent).toBe("Calendar1"));
    expect(calendarItem.querySelector("button")?.title).toBe("1 due");
    expect(iframeDoc.querySelector('[data-tiddly-part="sidebar:reminders"]')).toBeNull();

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(
      await iframeQueries.findByText("Reminders", { selector: '[data-tiddly-part="calendar:tabs"] button' }),
    );
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-part="calendar:view"]')?.textContent).toContain("Pay invoice"),
    );

    await user.click(await iframeQueries.findByText("More options…", { selector: "button" }));
    const dialog = within(await iframeQueries.findByRole("dialog"));
    await user.type(dialog.getByPlaceholderText("Remind me to…"), "Book dentist");
    await user.click(await iframeQueries.findByText("Save", { selector: "[role=dialog] button" }));
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-part="calendar:view"]')?.textContent).toContain("Book dentist"),
    );
  }, 30000);

  it("says once that a deadline is overdue", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    const late = new Date();
    late.setDate(late.getDate() - 3);
    (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } }).$tw.wiki.addTiddler({
      title: "File taxes",
      todo: "TODO",
      deadline: late.toLocaleDateString("sv"),
    });

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    const card = await waitFor(() => {
      const el = iframeDoc.querySelector('[data-tiddly-part="calendar:reminder"]');
      if (!el) throw new Error("no deadline card");
      return el;
    });
    expect(card.textContent?.match(/Overdue/g)).toHaveLength(1);
    expect(within(card as HTMLElement).getByText("Overdue by 3 days").className).toContain("text-destructive");
  }, 30000);

  it("has one reminder form on the Reminders tab, whose full dialog takes the typed text and saves on Enter", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    const headerButton = () => iframeQueries.queryByText("New reminder", { selector: "button" });

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await waitFor(() => expect(headerButton()).toBeTruthy());
    await user.click(
      await iframeQueries.findByText("Reminders", {
        selector: '[data-tiddly-part="calendar:tabs"] button',
      }),
    );
    const box = (await iframeQueries.findByPlaceholderText("Remind me to…")) as HTMLTextAreaElement;
    expect(headerButton()).toBeNull();

    await user.type(box, "one{Shift>}{Enter}{/Shift}two");
    const more = iframeQueries.getByText("More options…", { selector: "button" }) as HTMLButtonElement;
    expect(more.disabled).toBe(true);

    await user.clear(box);
    await user.type(box, "Book dentist");
    await user.click(more);
    const dialog = within(await iframeQueries.findByRole("dialog"));
    const title = dialog.getByPlaceholderText("Remind me to…") as HTMLInputElement;
    expect(title.value).toBe("Book dentist");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
    const view = iframeDoc.querySelector('[data-tiddly-part="calendar:view"]')!;
    await waitFor(() => expect(view.textContent).toContain("Book dentist"));
    expect(box.value).toBe("");
  }, 30000);

  it("counts only what is due beside Calendar, and names the deadlines in the header", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user } = await openWithOverdueReminder();
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    };
    await twPutTiddler("File taxes", { deadline: day(-1) });
    await twPutTiddler("Renew passport", { deadline: day(0) });
    await twPutTiddler("Send report", { deadline: day(3) });
    await waitForTiddlerSynced(iframeWin, "Send report");

    const button = await iframeQueries.findByLabelText("Calendar view");
    await waitFor(() => expect(button.title).toBe("3 due"));
    expect(iframeDoc.querySelector('[data-tiddly-part="sidebar:calendar"]')?.textContent).toBe("Calendar3");

    await user.click(button);
    await iframeQueries.findByText("0 events · 1 reminder · 3 deadlines");
    await user.click(
      await iframeQueries.findByText("Reminders", { selector: '[data-tiddly-part="calendar:tabs"] button' }),
    );
    await iframeQueries.findByText("3 due");
    expect(
      iframeQueries.getByText("Send report", { selector: '[data-tiddly-part="reminders:deadlines"] button' }),
    ).toBeTruthy();
  }, 30000);

  it("keeps the Reminders sidebar entry and its badge while the Calendar plugin is off", async () => {
    const off = encodeURIComponent(JSON.stringify(["$:/plugins/tiddly-calendar"]));
    const { iframeDoc, iframeQueries, user } = await openWithOverdueReminder(`?disabledPlugins=${off}`);

    const entry = await waitFor(() => {
      const el = iframeDoc.querySelector('[data-tiddly-part="sidebar:reminders"]');
      if (!el) throw new Error("no reminders item");
      return el;
    });
    await waitFor(() => expect(entry.textContent).toBe("Reminders1"));
    expect(iframeDoc.querySelector('[data-tiddly-part="sidebar:calendar"]')).toBeNull();

    await user.click(entry.querySelector("button")!);
    await iframeQueries.findByText("Pay invoice");
  }, 30000);
});

describe("calendar event names", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  type Fields = Record<string, unknown> | undefined;
  const openCalendarWithNote = async () => {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open();
    await twPutTiddler("Plain note", { tags: "work", text: "Keep me" });
    await waitForTiddlerSynced(opened.iframeWin, "Plain note");
    const fields = (title: string): Fields =>
      (
        opened.iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields: Fields } | undefined } } }
      ).$tw.wiki.getTiddler(title)?.fields as Fields;
    await opened.user.click(await opened.iframeQueries.findByLabelText("Calendar view"));
    return { ...opened, fields };
  };

  it("gives the focus back to New event when its dialog closes", async () => {
    const { iframeWin, iframeQueries, user } = await openCalendarWithNote();
    const opener = await iframeQueries.findByText("New event", { selector: "button" });
    opener.focus();
    await user.keyboard("{Enter}");
    await iframeQueries.findByRole("dialog", { name: "New event" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(opener));
  }, 30000);

  it("does not overwrite a note when a new event has its name", async () => {
    const { iframeQueries, user, fields } = await openCalendarWithNote();

    await user.click(await iframeQueries.findByText("New event", { selector: "button" }));
    await user.type(await iframeQueries.findByPlaceholderText("Team sync"), "Plain note");
    await user.click(await iframeQueries.findByText("Create", { selector: "button" }));

    await iframeQueries.findByText("Plain note (2)", { selector: "button" });
    expect(fields("Plain note")).toMatchObject({ text: "Keep me", tags: ["work"] });
    expect(fields("Plain note (2)")?.tags).toEqual(["CalendarEvent"]);
  }, 30000);

  it("does not overwrite a note when an event is renamed to its name", async () => {
    const { iframeWin, iframeQueries, user, fields } = await openCalendarWithNote();
    await twPutTiddler("Standup", { tags: "CalendarEvent", "calendar-start": "2030-01-01T09:00:00" });
    await waitForTiddlerSynced(iframeWin, "Standup");

    await user.click(await iframeQueries.findByText("Standup", { selector: "button" }));
    const input = await iframeQueries.findByDisplayValue("Standup");
    await user.clear(input);
    await user.type(input, "Plain note");
    await user.click(await iframeQueries.findByText("Save", { selector: "button" }));

    await iframeQueries.findByText("Plain note (2)", { selector: "button" });
    expect(fields("Plain note")).toMatchObject({ text: "Keep me", tags: ["work"] });
    expect(fields("Standup")).toBeUndefined();
  }, 30000);
});

describe("creating or importing from a calendar tab", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openRemindersTab = async () => {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open();
    await opened.user.click(await opened.iframeQueries.findByLabelText("Calendar view"));
    const openTab = async () => {
      await opened.user.click(
        await opened.iframeQueries.findByText("Reminders", {
          selector: '[data-tiddly-part="calendar:tabs"] button',
        }),
      );
      await waitFor(() => expect(opened.iframeDoc.querySelector('[data-tiddly-part="calendar:view"]')).toBeTruthy());
    };
    await openTab();
    return { ...opened, openTab };
  };

  it("shows a new event on the Events tab", async () => {
    const { iframeDoc, iframeQueries, user } = await openRemindersTab();

    await user.click(await iframeQueries.findByText("New event", { selector: "button" }));
    await user.type(await iframeQueries.findByPlaceholderText("Team sync"), "Standup");
    await user.click(await iframeQueries.findByText("Create", { selector: "button" }));

    await iframeQueries.findByText("Standup", {
      selector: '[data-tiddly-part="calendar:event"] button',
    });
    expect(iframeDoc.querySelector('[data-tiddly-part="calendar:view"]')).toBeNull();
  }, 30000);

  it("shows the import result, or its error, on the Events tab", async () => {
    const { iframeWin, iframeQueries, user, openTab } = await openRemindersTab();
    const bridge = (iframeWin as unknown as { __TW_TAURI_BRIDGE__: Record<string, unknown> }).__TW_TAURI_BRIDGE__;
    const importCalendar = async () => {
      await user.click(await iframeQueries.findByText("Import .ics", { selector: "button" }));
      await user.click(
        await iframeQueries.findByText("Import", {
          selector: "[role=dialog] button",
        }),
      );
    };

    bridge.pick_ics_files = async () => ["/tmp/team.ics"];
    bridge.import_tiddler_files = async () => ({
      imported: ["Offsite"],
      errors: [],
    });
    await importCalendar();
    await iframeQueries.findByText("Imported 1 event.");

    await openTab();
    bridge.import_tiddler_files = async () => {
      throw new Error("unreadable");
    };
    await importCalendar();
    await iframeQueries.findByText("Import failed: Error: unreadable");

    await openTab();
    bridge.pick_ics_files = async () => {
      throw new Error("no dialog");
    };
    await user.click(await iframeQueries.findByText("Import .ics", { selector: "button" }));
    await iframeQueries.findByText("Couldn't open the file picker: Error: no dialog");
  }, 30000);
});

describe("creating or importing under a calendar filter", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openFiltered = async () => {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open();
    for (const [title, source] of [
      ["Review", "Work"],
      ["Picnic", "Home"],
    ]) {
      await twPutTiddler(title, {
        tags: "CalendarEvent",
        "calendar-start": "2030-01-01T10:00:00",
        "calendar-source": source,
      });
      await waitForTiddlerSynced(opened.iframeWin, title);
    }
    await opened.user.click(await opened.iframeQueries.findByLabelText("Calendar view"));
    await opened.user.click(await opened.iframeQueries.findByRole("button", { name: "Work" }));
    const card = (title: string) =>
      opened.iframeQueries.queryByText(title, { selector: '[data-tiddly-part="calendar:event"] button' });
    await waitFor(() => expect(card("Picnic")).toBeNull());
    return { ...opened, card };
  };

  it("clears the filter for a new event it would hide, and keeps it otherwise", async () => {
    const { iframeQueries, user, card } = await openFiltered();
    const create = async (title: string, source: string) => {
      await user.click(await iframeQueries.findByText("New event", { selector: "button" }));
      await user.type(await iframeQueries.findByPlaceholderText("Team sync"), title);
      if (source) await user.type(await iframeQueries.findByLabelText("Calendar", { selector: "input" }), source);
      await user.click(await iframeQueries.findByText("Create", { selector: "button" }));
      await waitFor(() => expect(card(title)).toBeTruthy());
    };

    await create("Standup", "Work");
    expect(card("Picnic")).toBeNull();

    await create("Dentist", "");
    expect(card("Picnic")).toBeTruthy();
  }, 30000);

  it("clears the filter for an imported event it would hide, and keeps it otherwise", async () => {
    const { iframeWin, iframeQueries, user, card } = await openFiltered();
    const bridge = (iframeWin as unknown as { __TW_TAURI_BRIDGE__: Record<string, unknown> }).__TW_TAURI_BRIDGE__;
    const importing = async (title: string) => {
      bridge.pick_ics_files = async () => ["/tmp/team.ics"];
      bridge.import_tiddler_files = async () => ({ imported: [title], errors: [] });
      await user.click(await iframeQueries.findByText("Import .ics", { selector: "button" }));
      await user.click(await iframeQueries.findByText("Import", { selector: "[role=dialog] button" }));
      await iframeQueries.findByText("Imported 1 event.");
    };

    await importing("Review");
    expect(card("Picnic")).toBeNull();

    await importing("Picnic");
    await waitFor(() => expect(card("Picnic")).toBeTruthy());
  }, 30000);

  it("keeps the text in the Reminders quick-add box across a tab switch", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    const tab = async (name: string) =>
      user.click(await iframeQueries.findByText(name, { selector: '[data-tiddly-part="calendar:tabs"] button' }));
    const box = () => iframeQueries.findByPlaceholderText(/^Remind me to/);

    await tab("Reminders");
    await user.type(await box(), "Call the plumber");
    await tab("Events");
    await tab("Reminders");

    expect(((await box()) as HTMLTextAreaElement).value).toBe("Call the plumber");
  }, 30000);
});
