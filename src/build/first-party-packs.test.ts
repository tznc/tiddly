import { describe, expect, it } from "vitest";

import { foldIntoPluginPacks, parseTid } from "./first-party-packs";

const plugins = [{ slug: "tiddly-graph", name: "Graph", description: "Graph view" }];

describe("parseTid", () => {
  it("splits header fields from the body", () => {
    expect(parseTid("title: A\nmodule-type: widget\n\nbody: text\n")).toEqual({
      title: "A",
      "module-type": "widget",
      text: "body: text\n",
    });
  });
});

describe("foldIntoPluginPacks", () => {
  it("packs tiddlers that keep the title of a renamed plugin", () => {
    const files = new Map([["old.tid", "title: $:/plugins/tiddly-app-old/ui/View\n\nview"]]);
    const { write } = foldIntoPluginPacks(files, [{ ...plugins[0], formerSlug: "tiddly-old" }]);
    expect(write.map((file) => file.fileName)).toEqual(["tiddly-graph.plugin.tid"]);
    expect(Object.keys(JSON.parse(parseTid(write[0].content).text).tiddlers)).toEqual([
      "$:/plugins/tiddly-app-old/ui/View",
    ]);
  });

  it("folds a plugin's modules and template tiddlers into one JSON pack", () => {
    const files = new Map([
      [
        "tiddly-graph.tid",
        "title: $:/plugins/tiddly-app-graph/graph.js\ntype: application/javascript\nmodule-type: widget\n\nexports.x = 1;",
      ],
      [
        "$__plugins_tiddly-graph_ui_GraphView.tid",
        "title: $:/plugins/tiddly-app-graph/ui/GraphView\n\n<$tiddly-graph-page/>",
      ],
      ["Unrelated.tid", "title: $:/plugins/tiddly-app-shell/widgets\n\ncode"],
    ]);

    const { remove, write } = foldIntoPluginPacks(files, plugins);

    expect(remove.sort()).toEqual(["$__plugins_tiddly-graph_ui_GraphView.tid", "tiddly-graph.tid"]);
    expect(write).toHaveLength(1);
    const pack = parseTid(write[0].content);
    expect(write[0].fileName).toBe("tiddly-graph.plugin.tid");
    expect(pack).toMatchObject({
      title: "$:/plugins/tiddly-app-graph",
      name: "Graph",
      description: "Graph view",
      "plugin-type": "plugin",
      type: "application/json",
    });
    const inner = JSON.parse(pack.text).tiddlers;
    expect(Object.keys(inner).sort()).toEqual([
      "$:/plugins/tiddly-app-graph/graph.js",
      "$:/plugins/tiddly-app-graph/ui/GraphView",
    ]);
    expect(inner["$:/plugins/tiddly-app-graph/graph.js"]).toEqual({
      title: "$:/plugins/tiddly-app-graph/graph.js",
      type: "application/javascript",
      "module-type": "widget",
      text: "exports.x = 1;",
    });
  });

  it("merges loose tiddlers into a pack that already exists", () => {
    const existing = `title: $:/plugins/tiddly-app-graph\nplugin-type: plugin\ntype: application/json\n\n${JSON.stringify(
      {
        tiddlers: {
          "$:/plugins/tiddly-app-graph/styles": { title: "$:/plugins/tiddly-app-graph/styles", text: "css" },
        },
      },
    )}`;
    const files = new Map([
      ["tiddly-graph-pack.tid", existing],
      ["tiddly-graph.tid", "title: $:/plugins/tiddly-app-graph/graph.js\n\ncode"],
    ]);

    const { remove, write } = foldIntoPluginPacks(files, plugins);

    expect(remove.sort()).toEqual(["tiddly-graph-pack.tid", "tiddly-graph.tid"]);
    const inner = JSON.parse(parseTid(write[0].content).text).tiddlers;
    expect(Object.keys(inner).sort()).toEqual([
      "$:/plugins/tiddly-app-graph/graph.js",
      "$:/plugins/tiddly-app-graph/styles",
    ]);
  });

  it("leaves plugins outside the registry untouched", () => {
    const files = new Map([["tiddly-shell.tid", "title: $:/plugins/tiddly-app-shell/widgets\n\ncode"]]);

    expect(foldIntoPluginPacks(files, plugins)).toEqual({ remove: [], write: [] });
  });
});
