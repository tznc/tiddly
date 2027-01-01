import { describe, expect, it } from "vitest";
import { AGENT_TASK_TAG } from "../tiddly-ai/orchestrator";
import { BOARD_TAG } from "../tiddly-board/board-core";
import { createTree, insertChild, renameNode, ROOT_ID, treeToTiddlerPatches } from "../tiddly-bullets/bullets-core";
import { CANVAS_TAG } from "../tiddly-canvas/canvas-core";
import { REFERENCE_TAG } from "../tiddly-cite/config";
import { snapshotFields, snapshotTitle } from "../tiddly-pdf/region-core";
import { addedLabel, listInboxTitles, type InboxWiki, savePickedTags, tagProblem, whenLabel } from "./inbox-core";

const wikiOf = (tiddlers: Record<string, Record<string, unknown>>): InboxWiki => ({
  getTiddler: (title) => (tiddlers[title] ? { fields: tiddlers[title] } : undefined),
  filterTiddlers: () => Object.keys(tiddlers).sort(),
});

describe("listInboxTitles", () => {
  it("lists the newest note first, and notes with no valid created date last", () => {
    const wiki = wikiOf({
      "1 old": { created: new Date("2020-01-01") },
      "2 junk": { created: new Date("junk") },
      "3 new": { created: new Date("2026-01-01") },
      "4 none": {},
      "5 mid": { created: new Date("2024-01-01") },
      "6 mid": { created: new Date("2024-01-01") },
    });
    expect(listInboxTitles(wiki)).toEqual(["3 new", "5 mid", "6 mid", "1 old", "2 junk", "4 none"]);
  });

  it("leaves agent task cards out of the inbox", () => {
    const wiki = wikiOf({
      Note: { title: "Note" },
      "Task card": { title: "Task card", tags: AGENT_TASK_TAG, "agent-status": "todo" },
    });
    expect(listInboxTitles(wiki)).toEqual(["Note"]);
  });

  it("leaves canvas tiddlers out of the inbox", () => {
    const wiki = wikiOf({
      Note: { title: "Note" },
      "Thesis map": { title: "Thesis map", tags: CANVAS_TAG, type: "application/json" },
    });
    expect(listInboxTitles(wiki)).toEqual(["Note"]);
  });

  it("leaves boards out of the inbox", () => {
    const wiki = wikiOf({ Note: { title: "Note" }, Sprint: { title: "Sprint", tags: BOARD_TAG } });
    expect(listInboxTitles(wiki)).toEqual(["Note"]);
  });

  it("leaves dashboards out of the inbox", () => {
    const wiki = wikiOf({ Note: { title: "Note" }, Reading: { title: "Reading", tags: "$:/tags/Dashboard" } });
    expect(listInboxTitles(wiki)).toEqual(["Note"]);
  });

  it("leaves tiddly-cite reference tiddlers out of the inbox", () => {
    const wiki = wikiOf({
      Note: { title: "Note" },
      "@lee2020": { title: "@lee2020", tags: REFERENCE_TAG, "cite-key": "lee2020" },
    });
    expect(listInboxTitles(wiki)).toEqual(["Note"]);
  });

  it.each([
    ["journal entries", "2026-12-26", { tags: "Journal" }],
    ["calendar events", "Standup", { tags: "[[CalendarEvent]]" }],
    ["PDF highlights", "Highlight", { tags: "[[Paper.pdf]] pdf-annotation", text: "a quote" }],
    ["region snapshots", snapshotTitle("Highlight"), snapshotFields("Highlight", "data:image/png;base64,AA", "")],
    ["the welcome note", "GettingStarted", { text: "Welcome" }],
  ])("leaves %s out of the inbox", (_kind, title, fields) => {
    const wiki = wikiOf({ Note: { title: "Note" }, [title]: { title, ...fields } });
    expect(listInboxTitles(wiki)).toEqual(["Note"]);
  });

  it("leaves the cards of a tree out, unless the user put one in or its tree is gone", () => {
    const card = (title: string, root: string, more = {}) => ({ title, "tree-root": root, ...more });
    const wiki = wikiOf({
      Trip: { title: "Trip", tags: "$:/tags/TreeRoot" },
      "Trip/Card 1": card("Trip/Card 1", "Trip"),
      "Trip/Card 2": card("Trip/Card 2", "Trip", { tag: "inbox" }),
      "Lost/Card 1": card("Lost/Card 1", "Lost"),
    });
    expect(listInboxTitles(wiki)).toEqual(["Lost/Card 1", "Trip", "Trip/Card 2"].sort());
  });

  it("leaves only the empty lines of an outline out", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Untitled");
    tree = renameNode(tree, "Untitled", "call the bank");
    tree = insertChild(tree, ROOT_ID, "Untitled");
    tree = insertChild(tree, "call the bank", "Untitled 2");
    tree = insertChild(tree, ROOT_ID, "Untitled 3");
    const lines = Object.fromEntries(
      treeToTiddlerPatches(tree).nodes.map(({ title, fields }) => [title, { title, ...fields }]),
    );
    const wiki = wikiOf({ ...lines, "Untitled 3": { ...lines["Untitled 3"], text: "has a body" } });
    expect(listInboxTitles(wiki)).toEqual(["Untitled 3", "call the bank"]);
  });

  it("keeps a note named Untitled that is not an outline line, and other tagged notes", () => {
    const wiki = wikiOf({ Untitled: { title: "Untitled" }, Soup: { title: "Soup", tags: "cooking" } });
    expect(listInboxTitles(wiki)).toEqual(["Soup", "Untitled"]);
  });

  it("leaves a web clip's picture out, but not the note that shows it", () => {
    const clip = (title: string, more = {}) => ({
      title,
      type: "image/png",
      "web-source": "https://a.test/#",
      ...more,
    });
    const wiki = wikiOf({
      "A page": { title: "A page", text: "> a quote" },
      "A page clip.png": clip("A page clip.png"),
      "Kept clip.png": clip("Kept clip.png", { tag: "inbox" }),
    });
    expect(listInboxTitles(wiki)).toEqual(["A page", "Kept clip.png"]);
  });

  it("keeps an app-made note that was put in the inbox", () => {
    const wiki = wikiOf({ "2026-12-26": { title: "2026-12-26", tags: "Journal", tag: "inbox" } });
    expect(listInboxTitles(wiki)).toEqual(["2026-12-26"]);
  });
});

describe("savePickedTags", () => {
  it("keeps a tag with brackets that the note already has", () => {
    const fields = { tags: "[[[x] y]] herbs", tag: "inbox" };
    expect(savePickedTags(fields, new Set(["[x] y", "herbs", "garden"])).tags).toBe("[[[x] y]] herbs garden");
  });
});

describe("tagProblem", () => {
  it("says why a name cannot be a tag", () => {
    expect(tagProblem("$:/tags/Macro")).toBe("Names that start with “$:/” belong to the app.");
    expect(tagProblem("a]] b")).toBe("A tag cannot hold these brackets.");
    expect(tagProblem("garden")).toBeUndefined();
    expect(tagProblem("[x] y")).toBeUndefined();
  });
});

describe("whenLabel", () => {
  const now = new Date(2026, 11, 31, 23, 0);

  it.each([
    [new Date(2026, 11, 31, 23, 30), /^today, 11:30\sPM$/],
    [new Date(2027, 0, 1, 10, 52), /^tomorrow, 10:52\sAM$/],
    [new Date(2027, 0, 3, 9, 0), /^Jan 3, 2027, 9:00\sAM$/],
    [new Date(2026, 11, 24, 9, 0), /^Dec 24, 9:00\sAM$/],
  ])("names %s from New Year's Eve", (date, label) => {
    expect(whenLabel(date.toISOString(), now)).toMatch(label);
  });

  it.each([
    [new Date(2027, 0, 1, 9, 0), new Date(2026, 11, 31, 15, 15), /^yesterday, 3:15\sPM$/],
    [new Date(2026, 11, 1, 0, 30), new Date(2026, 10, 30, 23, 50), /^yesterday, 11:50\sPM$/],
  ])("names the day before %s", (from, date, label) => {
    expect(whenLabel(date.toISOString(), from)).toMatch(label);
  });

  it("shows a value that is no date as it is", () => {
    expect(whenLabel("later", now)).toBe("later");
  });
});

describe("addedLabel", () => {
  const now = new Date(2026, 11, 31, 23, 0);

  it.each([
    [new Date(2026, 11, 31, 13, 7), /^Today, 1:07\sPM$/],
    [new Date(2026, 11, 23, 9, 0), /^Dec 23, 2026$/],
    [undefined, /^$/],
    [new Date("junk"), /^$/],
  ])("dates a note created %s", (created, label) => {
    expect(addedLabel(created, now)).toMatch(label);
  });
});
