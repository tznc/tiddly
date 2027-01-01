import { afterEach, describe, expect, it } from "vitest";

import { listPlugins, openDesktopPath, setPluginDisabled, twPutTiddler } from "../src/lib/api";
import { TestWiki } from "./test-utils";

describe("plugin settings commands", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("lists plugin tiddlers from the wiki folder", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler("$:/plugins/acme/kanban", {
      type: "application/json",
      "plugin-type": "plugin",
      name: "Kanban",
      text: '{"tiddlers":{}}',
    });

    const list = await listPlugins();

    expect(list.installed).toEqual([
      expect.objectContaining({
        title: "$:/plugins/acme/kanban",
        name: "Kanban",
        pluginType: "plugin",
      }),
    ]);
    expect(list.disabled).toEqual([]);
  });

  it("round-trips the disabled state", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);

    await setPluginDisabled("$:/plugins/tiddly-app-graph", true);
    expect((await listPlugins()).disabled).toEqual(["$:/plugins/tiddly-app-graph"]);

    await setPluginDisabled("$:/plugins/tiddly-app-graph", false);
    expect((await listPlugins()).disabled).toEqual([]);
  });
});
