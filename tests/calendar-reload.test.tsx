import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { anchorTag } from "../src/wiki/plugins/anchors";
import { CALENDAR_VIEW_TITLE } from "../src/wiki/plugins/tiddly-calendar/calendar-core";
import { TestWiki } from "./test-utils";

type Wiki = {
  addTiddler(fields: Record<string, unknown>): void;
  deleteTiddler(title: string): void;
  renameTiddler(from: string, to: string): void;
  filterTiddlers(filter: string, widget?: unknown): string[];
};

const PLUGIN = "$:/plugins/me/trips";

describe("when the Calendar page reads the wiki again", () => {
  let testWiki: TestWiki | undefined;

  afterEach(() => {
    testWiki?.disposeWikiShellIframe();
    testWiki = undefined;
  });

  it("reads after a change to something it shows, and after no other change", async () => {
    render(<App />);
    testWiki = new TestWiki();
    const { iframeDoc, iframeWin } = await testWiki.open();
    const view = iframeWin as unknown as { $tw: { wiki: Wiki }; Date: DateConstructor };
    const wiki = view.$tw.wiki;
    const text = (part: string) =>
      [...iframeDoc.querySelectorAll(`[data-tiddly-part="calendar:${part}"]`)].map((el) => el.textContent).join(" | ");
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    };
    const event = { title: "Trip", tags: "CalendarEvent", "calendar-start": day(1), "calendar-all-day": "yes" };
    const filter = vi.spyOn(wiki, "filterTiddlers");
    const loads = () => filter.mock.calls.filter(([f]) => f.startsWith("[tag[CalendarEvent]")).length;
    const settled = () => new Promise((done) => setTimeout(done, 150));
    const shows = (part: string, pattern: RegExp) => waitFor(() => expect(text(part)).toMatch(pattern));
    const hides = (part: string, pattern: RegExp) => waitFor(() => expect(text(part)).not.toMatch(pattern));

    wiki.addTiddler(event);
    wiki.addTiddler({ title: "$:/StoryList", list: [CALENDAR_VIEW_TITLE] });
    await shows("event", /Trip/);
    await settled();

    const before = loads();
    wiki.addTiddler({ title: "A note", text: "words" });
    wiki.addTiddler({ ...event, title: "Draft of 'Trip'", "draft.of": "Trip", "draft.title": "Trip" });
    wiki.addTiddler({ title: "$:/temp/x", text: "x" });
    wiki.addTiddler({ title: "$:/HistoryList", "current-tiddler": "A note" });
    await settled();
    wiki.deleteTiddler("A note");
    wiki.deleteTiddler("Draft of 'Trip'");
    await settled();
    expect(loads()).toBe(before);

    wiki.addTiddler({ ...event, "calendar-location": "Lisbon" });
    await shows("event", /Lisbon/);
    wiki.addTiddler({ ...event, tags: "" });
    await hides("event", /Trip/);
    wiki.addTiddler(event);
    await shows("event", /Trip/);
    wiki.addTiddler({ ...event, "draft.of": "Other" });
    await hides("event", /Trip/);
    wiki.addTiddler(event);
    await shows("event", /Trip/);
    wiki.renameTiddler("Trip", "Journey");
    await shows("event", /Journey/);
    await hides("event", /Trip/);
    wiki.deleteTiddler("Journey");
    await hides("event", /Journey/);

    wiki.addTiddler({ title: "Report", deadline: day(1) });
    await shows("reminder", /Report.*Due tomorrow/);
    wiki.addTiddler({ title: "Report", deadline: day(2) });
    await shows("reminder", /Due in 2 days/);
    wiki.addTiddler({ title: "Report" });
    await hides("reminder", /Report/);
    wiki.addTiddler({ title: "Report", deadline: day(2), todo: "WAIT" });
    await shows("reminder", /Report/);
    wiki.addTiddler({ title: "$:/config/tiddly-org/todo-keywords", text: "TODO | WAIT" });
    await hides("reminder", /Report/);
    wiki.deleteTiddler("$:/config/tiddly-org/todo-keywords");
    await shows("reminder", /Report/);
    wiki.addTiddler({ title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-org", text: "yes" });
    await hides("reminder", /Report/);
    wiki.deleteTiddler("$:/config/Plugins/Disabled/$:/plugins/tiddly-app-org");
    await shows("reminder", /Report/);
    wiki.renameTiddler("Report", "Essay");
    await shows("reminder", /Essay/);
    wiki.deleteTiddler("Essay");
    await hides("reminder", /Essay/);

    wiki.addTiddler({
      title: "$:/plugins/tiddly-app-reminders/Store",
      type: "application/json",
      text: JSON.stringify({
        version: 1,
        items: { r: { id: "r", text: "Water", schedule: { type: "once", at: `${day(1)}T12:00:00Z` }, done: false } },
      }),
    });
    await shows("reminder", /Water/);

    wiki.addTiddler({ title: "My tab", tags: [anchorTag("calendar-views")], caption: "Mine", text: "hi" });
    await shows("tabs", /Mine/);
    wiki.addTiddler({ title: "My tab", tags: [anchorTag("calendar-views")], caption: "Yours", text: "hi" });
    await shows("tabs", /Yours/);
    wiki.addTiddler({ title: "My tab", caption: "Yours", text: "hi" });
    await hides("tabs", /Yours/);

    const pack = (caption: string) => ({
      title: PLUGIN,
      type: "application/json",
      "plugin-type": "plugin",
      text: JSON.stringify({
        tiddlers: { [`${PLUGIN}/tab`]: { tags: anchorTag("calendar-views"), caption, text: "trips" } },
      }),
    });
    wiki.addTiddler(pack("Packed"));
    const plugins = wiki as unknown as {
      readPluginInfo(): void;
      registerPluginTiddlers(type: string): void;
      unpackPluginTiddlers(): void;
    };
    plugins.readPluginInfo();
    plugins.registerPluginTiddlers("plugin");
    plugins.unpackPluginTiddlers();
    await shows("tabs", /Packed/);

    await shows("event", /^$/);
    wiki.addTiddler(event);
    await shows("event", /Trip/);
    const label = () => iframeDoc.querySelector("[data-day] > div")?.textContent;
    wiki.deleteTiddler("$:/plugins/tiddly-app-reminders/Store");
    await waitFor(() => expect(label()).toBe("Tomorrow"));
    const Real = view.Date;
    view.Date = class extends Real {
      constructor(...args: unknown[]) {
        super(...((args.length ? args : [Real.now() + 86_400_000]) as [number]));
      }
    } as DateConstructor;
    wiki.addTiddler({ title: "A note", text: "written after midnight" });
    await waitFor(() => expect(label()).toBe("Today"));
    view.Date = Real;

    wiki.addTiddler({ title: "$:/temp/tiddly-calendar/new", text: "yes" });
    await waitFor(() => expect(iframeDoc.querySelector("#cal-title")).not.toBeNull());
  }, 90000);
});
