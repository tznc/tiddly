import { render, waitFor } from "@testing-library/react";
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

describe("calendar reminders", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const STORE = "$:/plugins/tiddly-reminders/Store";
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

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
    expect(calendarItem.querySelector("button")?.title).toBe("1 reminder due");
    expect(iframeDoc.querySelector('[data-tiddly-part="sidebar:reminders"]')).toBeNull();

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(
      await iframeQueries.findByText("Reminders", { selector: '[data-tiddly-part="calendar:tabs"] button' }),
    );
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-part="calendar:view"]')?.textContent).toContain("Pay invoice"),
    );

    await user.click(await iframeQueries.findByText("New reminder", { selector: "button" }));
    await user.type(await iframeQueries.findByPlaceholderText("Remind me to…"), "Book dentist");
    await user.click(await iframeQueries.findByText("Save", { selector: "[role=dialog] button" }));
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-part="calendar:view"]')?.textContent).toContain("Book dentist"),
    );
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

describe("calendar field", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openCalendarWithEvents = async (sources: Record<string, string>) => {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open();
    for (const [title, source] of Object.entries(sources)) {
      await twPutTiddler(title, {
        tags: "CalendarEvent",
        "calendar-start": "2030-01-01T09:00:00",
        "calendar-source": source,
      });
      await waitForTiddlerSynced(opened.iframeWin, title);
    }
    await opened.user.click(await opened.iframeQueries.findByLabelText("Calendar view"));
    const press = async (name: string) => opened.user.click(await opened.iframeQueries.findByRole("button", { name }));
    const calendarField = () => opened.iframeQueries.findByLabelText("Calendar") as Promise<HTMLInputElement>;
    const sourceOf = (title: string) =>
      (
        opened.iframeWin as unknown as {
          $tw: {
            wiki: {
              getTiddler(t: string): { fields: Record<string, unknown> } | undefined;
            };
          };
        }
      ).$tw.wiki.getTiddler(title)?.fields["calendar-source"];
    return { ...opened, press, calendarField, sourceOf };
  };

  it("offers the calendars in use and keeps their spelling", async () => {
    const { user, press, calendarField, sourceOf } = await openCalendarWithEvents({
      Standup: "Work",
      Dentist: "Personal",
    });

    await press("New event");
    const field = await calendarField();
    expect([...(field.list?.querySelectorAll("option") ?? [])].map((o) => o.value)).toEqual(["Personal", "Work"]);
    await user.type(field, "work");
    await user.type(field.ownerDocument.getElementById("cal-title")!, "Review");
    await press("Create");

    await waitFor(() => expect(sourceOf("Review")).toBe("Work"));
  }, 30000);

  it("lets the only event of a calendar change its capitals", async () => {
    const { user, press, calendarField, sourceOf } = await openCalendarWithEvents({ Standup: "work" });

    await press("Standup");
    const field = await calendarField();
    await user.clear(field);
    await user.type(field, "Work");
    await press("Save");

    await waitFor(() => expect(sourceOf("Standup")).toBe("Work"));
  }, 30000);

  it("changes the capitals while another event keeps the old spelling", async () => {
    const { user, press, calendarField, sourceOf } = await openCalendarWithEvents({
      Standup: "work",
      Dentist: "work",
    });

    await press("Standup");
    const field = await calendarField();
    await user.clear(field);
    await user.type(field, "Work");
    await press("Save");

    await waitFor(() => expect(sourceOf("Standup")).toBe("Work"));
    expect(sourceOf("Dentist")).toBe("work");
  }, 30000);

  it("starts a new event in the filtered calendar", async () => {
    const { press, calendarField } = await openCalendarWithEvents({
      Standup: "Work",
      Dentist: "Personal",
    });

    await press("New event");
    expect((await calendarField()).value).toBe("");
    await press("Cancel");

    await press("Work");
    await press("New event");
    expect((await calendarField()).value).toBe("Work");
  }, 30000);
});
