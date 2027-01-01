import { describe, expect, it } from "vitest";
import { summarizePack } from "./plugin-review";

const pack = (tiddlers: Record<string, Record<string, string>>) => ({
  title: "$:/plugins/user/habits",
  name: "Habits",
  description: "Habit tracker",
  version: "0.0.2",
  text: JSON.stringify({ tiddlers }),
});

/* The review dialog groups a pack's inner tiddlers by how much they can do. */
describe("summarizePack", () => {
  it("separates JS modules, overrides of other tiddlers and plain content", () => {
    const summary = summarizePack(
      pack({
        "$:/plugins/user/habits/widget.js": { type: "application/javascript", "module-type": "widget" },
        "$:/plugins/user/habits/styles.css": { type: "text/css" },
        "$:/plugins/tiddly-app-inbox/styles.css": { type: "text/css" },
        "$:/plugins/user/habits/page": {},
      }),
    );
    expect(summary).toEqual({
      name: "Habits",
      description: "Habit tracker",
      version: "0.0.2",
      modules: ["$:/plugins/user/habits/widget.js"],
      overrides: ["$:/plugins/tiddly-app-inbox/styles.css"],
      content: ["$:/plugins/user/habits/page", "$:/plugins/user/habits/styles.css"],
      error: null,
    });
  });

  it("counts a tiddler with a module-type as a module whatever its type", () => {
    const summary = summarizePack(pack({ "$:/plugins/user/habits/x": { "module-type": "startup" } }));
    expect(summary.modules).toEqual(["$:/plugins/user/habits/x"]);
  });

  it("reports a body that is not a plugin pack", () => {
    const summary = summarizePack({ title: "$:/plugins/user/broken", text: "{not json" });
    expect(summary.name).toBe("$:/plugins/user/broken");
    expect(summary.error).toBe("The plugin body is not valid JSON.");
    expect(summary.modules).toEqual([]);
  });
});
