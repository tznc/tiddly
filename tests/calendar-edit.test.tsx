import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { CALENDAR_VIEW_TITLE } from "../src/wiki/plugins/tiddly-calendar/calendar-core";
import { TestWiki } from "./test-utils";

const EVENT = {
  title: "Team sync",
  tags: "CalendarEvent work",
  type: "text/x-markdown",
  text: "Weekly agenda.",
  "calendar-uid": "sync-1",
  "calendar-start": "2026-08-14T09:00:00Z",
  "calendar-end": "2026-08-14T10:00:00Z",
  "calendar-all-day": "no",
  "calendar-location": "Room 1",
  "calendar-source": "Work",
  "calendar-rrule": "FREQ=WEEKLY",
  "calendar-status": "confirmed",
  "calendar-organizer": "ana@example.test",
  "x-custom": "kept",
};

type Wiki = {
  addTiddler(fields: Record<string, unknown>): void;
  deleteTiddler(title: string): void;
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
};

describe("calendar Edit event dialog", () => {
  let testWiki: TestWiki | undefined;

  afterEach(() => {
    testWiki?.disposeWikiShellIframe();
    testWiki = undefined;
  });

  const openEvent = async (story: string = CALENDAR_VIEW_TITLE, button = "Team sync") => {
    render(<App />);
    testWiki = new TestWiki();
    const session = await testWiki.open();
    const wiki = (session.iframeWin as unknown as { $tw: { wiki: Wiki } }).$tw.wiki;
    wiki.addTiddler(EVENT);
    wiki.addTiddler({ title: "$:/StoryList", list: [story] });
    await session.user.click(await session.iframeQueries.findByRole("button", { name: button }));
    const field = async (label: string) =>
      (await session.iframeQueries.findByLabelText(label, { selector: "input, textarea" })) as HTMLInputElement;
    const save = async () => session.user.click(session.iframeQueries.getByRole("button", { name: "Save" }));
    return { ...session, wiki, field, save };
  };

  it("writes only the changed fields over a teammate's changes, also on rename", async () => {
    const { wiki, field, save, user } = await openEvent();
    await user.clear(await field("Title"));
    await user.type(await field("Title"), "Planning");
    await user.clear(await field("Calendar"));
    const theirs = {
      tags: "CalendarEvent work urgent",
      text: "Their agenda.",
      "calendar-location": "Room 2",
      "calendar-start": "2026-08-15T11:00:00Z",
      "calendar-end": "2026-08-15T12:00:00Z",
    };
    wiki.addTiddler({ ...EVENT, ...theirs });
    await save();

    await waitFor(() => expect(wiki.getTiddler("Planning")).toBeDefined());
    expect(wiki.getTiddler("Team sync")).toBeUndefined();
    const { tags, modified, modifier, ...fields } = wiki.getTiddler("Planning")!.fields;
    expect([modified, modifier]).not.toContain(undefined);
    const { tags: _, ...expected } = { ...EVENT, ...theirs, title: "Planning", "calendar-source": "" };
    expect(tags).toEqual(["CalendarEvent", "work", "urgent"]);
    expect(fields).toEqual(expected);
  });

  it("updates links to an event that gets a new title, and leaves tags alone", async () => {
    const { wiki, field, save, user } = await openEvent();
    wiki.addTiddler({ title: "Wikitext note", text: "See [[Team sync]].", tags: ["Team sync"] });
    wiki.addTiddler({ title: "Markdown note", type: "text/x-markdown", text: "See [notes](#Team%20sync)." });
    await user.clear(await field("Title"));
    await user.type(await field("Title"), "Planning");
    await save();

    await waitFor(() => expect(wiki.getTiddler("Wikitext note")!.fields.text).toBe("See [[Planning]]."));
    expect(wiki.getTiddler("Markdown note")!.fields.text).toBe("See [notes](#Planning).");
    expect(wiki.getTiddler("Wikitext note")!.fields.tags).toEqual(["Team sync"]);
  });

  it("keeps the tags, repeat and note type on a save from the note's Edit event button", async () => {
    const { wiki, field, save, user } = await openEvent(EVENT.title, "Edit event");
    await user.clear(await field("Location"));
    await user.type(await field("Location"), "Room 2");
    await save();

    await waitFor(() => expect(wiki.getTiddler("Team sync")!.fields["calendar-location"]).toBe("Room 2"));
    const { tags, modified, modifier, ...fields } = wiki.getTiddler("Team sync")!.fields;
    const { tags: _, ...expected } = { ...EVENT, "calendar-location": "Room 2" };
    expect([modified, modifier]).not.toContain(undefined);
    expect(tags).toEqual(["CalendarEvent", "work"]);
    expect(fields).toEqual(expected);
  });

  it("clears a location that the user empties", async () => {
    const { wiki, field, save, user } = await openEvent();
    await user.clear(await field("Location"));
    await save();

    await waitFor(() => expect(wiki.getTiddler("Team sync")!.fields["calendar-location"]).toBe(""));
    expect(wiki.getTiddler("Team sync")!.fields).toMatchObject({ type: "text/x-markdown", "x-custom": "kept" });
  });

  it("dates a new event, and an edit keeps its created date", async () => {
    const { wiki, field, save, user, iframeQueries } = await openEvent();
    await user.click(iframeQueries.getByRole("button", { name: "Cancel" }));
    await user.click(iframeQueries.getByRole("button", { name: "New event" }));
    await user.type(await field("Title"), "Lunch");
    await user.click(iframeQueries.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(wiki.getTiddler("Lunch")?.fields.created).toBeDefined());
    expect(wiki.getTiddler("Lunch")!.fields.modified).toBeDefined();

    const old = "20200101000000000";
    wiki.addTiddler({ ...wiki.getTiddler("Lunch")!.fields, created: old, modified: old });
    const { created, modified } = wiki.getTiddler("Lunch")!.fields;
    await user.click(await iframeQueries.findByRole("button", { name: "Lunch" }));
    await user.type(await field("Location"), "Cafe");
    await save();

    await waitFor(() => expect(wiki.getTiddler("Lunch")!.fields["calendar-location"]).toBe("Cafe"));
    expect(wiki.getTiddler("Lunch")!.fields.created).toEqual(created);
    expect(wiki.getTiddler("Lunch")!.fields.modified).not.toEqual(modified);
  });

  it("does not bring back an event that was deleted while the dialog was open", async () => {
    const { wiki, field, save, user, iframeQueries } = await openEvent();
    await user.type(await field("Location"), " annex");
    wiki.deleteTiddler("Team sync");
    await save();

    expect((await iframeQueries.findByRole("alert")).textContent).toContain("deleted");
    expect((await field("Location")).value).toBe("Room 1 annex");
    expect(wiki.getTiddler("Team sync")).toBeUndefined();
  });
});
