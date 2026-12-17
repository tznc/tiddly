import { describe, expect, it } from "vitest";
import { AGENT_TASK_TAG } from "../tiddly-ai/orchestrator";
import { CANVAS_TAG } from "../tiddly-canvas/canvas-core";
import { listInboxTitles, type InboxWiki } from "./inbox-core";

const wikiOf = (tiddlers: Record<string, Record<string, unknown>>): InboxWiki => ({
  getTiddler: (title) => (tiddlers[title] ? { fields: tiddlers[title] } : undefined),
  filterTiddlers: () => Object.keys(tiddlers).sort(),
});

describe("listInboxTitles", () => {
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
});
