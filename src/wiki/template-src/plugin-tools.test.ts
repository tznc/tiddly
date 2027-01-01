import { describe, expect, it, vi } from "vitest";
import { installPluginTools, listPlugins, readPlugin, runPluginTool, type ToolWiki } from "./plugin-tools";

type Fields = Record<string, string>;

const fakeWiki = (
  tiddlers: Fields[],
  registered: Record<string, { tiddlers: Record<string, Fields> }> = {},
): ToolWiki => {
  const byTitle = new Map(tiddlers.map((fields) => [fields.title, fields]));
  return {
    allTitles: () => [...byTitle.keys()],
    getFields: (title) => byTitle.get(title),
    getPluginInfo: (title) => registered[title],
    widgetNames: () => ["list", "link"],
    writeTiddler: async (fields) => {
      byTitle.set(fields.title, fields);
    },
    listVersions: async (title) => [{ id: 2, changeType: "save", snapshotAt: "20261218", revision: title }],
    restoreVersion: async (title, versionId) => {
      byTitle.set(title, { title, restored: String(versionId) });
    },
  };
};

const inbox = {
  title: "$:/plugins/tiddly-app-inbox",
  type: "application/json",
  "plugin-type": "plugin",
  name: "Inbox",
  description: "Inbox, snooze and daily journal.",
  text: "",
};
const inboxInfo = {
  tiddlers: {
    "$:/plugins/tiddly-app-inbox/inbox.js": {
      type: "application/javascript",
      "module-type": "widget",
      text: "x".repeat(30000),
    },
    "$:/plugins/tiddly-app-inbox/styles.css": { type: "text/css", tags: "$:/tags/Stylesheet", text: ".row{}" },
  },
};
const pending = {
  title: "$:/plugins/user/habits",
  type: "application/json",
  "plugin-type": "plugin",
  name: "Habits",
  text: JSON.stringify({ tiddlers: { "$:/plugins/user/habits/page": { text: "<$habits/>" } } }),
};

/* Iframe side of the agent's plugin tools: answers from the booted wiki. */
describe("plugin tools", () => {
  const wiki = fakeWiki(
    [
      inbox,
      pending,
      { title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-graph", text: "yes" },
      { title: "Note", text: "hi" },
    ],
    { "$:/plugins/tiddly-app-inbox": inboxInfo },
  );

  it("lists plugin packs with status and whether they carry JavaScript", () => {
    expect(listPlugins(wiki, { pending: ["$:/plugins/user/habits"] }, {})).toEqual([
      {
        title: "$:/plugins/tiddly-app-inbox",
        name: "Inbox",
        description: "Inbox, snooze and daily journal.",
        version: null,
        status: "enabled",
        hasJavaScript: true,
        tiddlerCount: 2,
      },
      {
        title: "$:/plugins/user/habits",
        name: "Habits",
        description: null,
        version: null,
        status: "pending-review",
        hasJavaScript: false,
        tiddlerCount: 1,
      },
    ]);
  });

  it("filters the list by a query", () => {
    expect(listPlugins(wiki, { pending: [] }, { query: "snooze" }).map((plugin) => plugin.title)).toEqual([
      "$:/plugins/tiddly-app-inbox",
    ]);
  });

  it("reads inner tiddlers by type and cuts long text unless asked for by title", () => {
    const css = readPlugin(wiki, { plugin: "$:/plugins/tiddly-app-inbox", type: "text/css" });
    expect(css.tiddlers).toEqual([
      { title: "$:/plugins/tiddly-app-inbox/styles.css", type: "text/css", tags: "$:/tags/Stylesheet", text: ".row{}" },
    ]);

    const all = readPlugin(wiki, { plugin: "$:/plugins/tiddly-app-inbox" });
    const js = all.tiddlers.find((tiddler) => tiddler.title.endsWith("inbox.js"));
    expect(js?.text.length).toBeLessThan(21000);
    expect(js?.text).toMatch(/cut at 20000 of 30000 characters/);

    const asked = readPlugin(wiki, {
      plugin: "$:/plugins/tiddly-app-inbox",
      titles: ["$:/plugins/tiddly-app-inbox/inbox.js"],
    });
    expect(asked.tiddlers[0].text).toHaveLength(30000);
  });

  it("reads a pack that is not registered from its JSON body", () => {
    expect(readPlugin(wiki, { plugin: "$:/plugins/user/habits" }).tiddlers).toEqual([
      { title: "$:/plugins/user/habits/page", text: "<$habits/>" },
    ]);
  });

  it("writes a pending pack and returns its validation", async () => {
    const scratch = fakeWiki([]);
    const result = await runPluginTool(scratch, { pending: [] }, "plugin_write", {
      slug: "today",
      tiddlers: { tab: { tags: "$:/tags/SideBar", text: "<$list/>" } },
    });
    expect(result).toMatchObject({ title: "$:/plugins/user/today", version: "0.0.1", status: "pending-review" });
    expect((result as { validation: { ok: boolean } }).validation.ok).toBe(true);
    expect(scratch.getFields("$:/plugins/user/today")?.["plugin-type"]).toBe("plugin");
  });

  it("lists a user plugin's versions and restores one as pending", async () => {
    const scratch = fakeWiki([]);
    expect(
      await runPluginTool(scratch, { pending: [] }, "plugin_history", { plugin: "$:/plugins/user/habits" }),
    ).toEqual([{ id: 2, changeType: "save", snapshotAt: "20261218", revision: "$:/plugins/user/habits" }]);
    expect(
      await runPluginTool(scratch, { pending: [] }, "plugin_revert", {
        plugin: "$:/plugins/user/habits",
        versionId: 2,
      }),
    ).toMatchObject({ status: "pending-review" });
    expect(scratch.getFields("$:/plugins/user/habits")?.restored).toBe("2");
  });

  it("keeps history and revert to user plugins", async () => {
    await expect(
      runPluginTool(wiki, { pending: [] }, "plugin_revert", { plugin: "$:/plugins/tiddly-app-inbox", versionId: 1 }),
    ).rejects.toThrow("Only user plugins");
  });

  it("exports a pack as an importable JSON array", async () => {
    const result = (await runPluginTool(wiki, { pending: [] }, "plugin_export", {
      plugin: "$:/plugins/user/habits",
    })) as {
      fileName: string;
      json: string;
    };
    expect(result.fileName).toBe("habits.json");
    expect(JSON.parse(result.json)).toEqual([pending]);
  });

  it("validates a pack by title", async () => {
    expect(await runPluginTool(wiki, { pending: [] }, "plugin_validate", { plugin: "$:/plugins/user/habits" })).toEqual(
      {
        ok: false,
        errors: [
          { tiddler: "$:/plugins/user/habits/page", message: 'Uses <$habits>, but no widget module exports "habits".' },
        ],
        warnings: [],
        risks: [],
      },
    );
  });

  it("refuses a title that is not a plugin", () => {
    expect(() => readPlugin(wiki, { plugin: "Note" })).toThrow("Not a plugin: Note");
  });
});

describe("installPluginTools", () => {
  const fakeWindow = () => {
    const posted: unknown[] = [];
    const parent = { postMessage: (message: unknown) => posted.push(message) };
    const listeners: ((event: MessageEvent) => void)[] = [];
    const win = {
      parent,
      addEventListener: (_: string, listener: (event: MessageEvent) => void) => listeners.push(listener),
    } as unknown as Window;
    const send = (data: unknown, source: unknown) =>
      listeners.forEach((listener) => listener({ data, source } as MessageEvent));
    return { win, parent, posted, send };
  };
  const tw = {
    wiki: {
      allTitles: () => [inbox.title],
      getTiddler: (title: string) => (title === inbox.title ? { fields: inbox } : undefined),
      getPluginInfo: (title: string) => (title === inbox.title ? inboxInfo : undefined),
    },
  };

  it("answers a tool call from the shell", async () => {
    const { win, parent, posted, send } = fakeWindow();
    installPluginTools(win, tw);
    send({ type: "tiddly:plugin-tool", id: 7, name: "plugin_list", arguments: {}, context: { pending: [] } }, parent);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(posted).toEqual([
      {
        type: "tiddly:plugin-tool-result",
        id: 7,
        result: [expect.objectContaining({ title: inbox.title, status: "enabled" })],
      },
    ]);
  });

  it("answers a failing call with its error", async () => {
    const { win, parent, posted, send } = fakeWindow();
    installPluginTools(win, tw);
    send({ type: "tiddly:plugin-tool", id: 8, name: "plugin_read", arguments: { plugin: "Nope" } }, parent);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(posted).toEqual([{ type: "tiddly:plugin-tool-result", id: 8, error: "Not a plugin: Nope" }]);
  });

  it("ignores tool calls from anything but the shell", () => {
    const { win, posted, send } = fakeWindow();
    installPluginTools(win, tw);
    send({ type: "tiddly:plugin-tool", id: 9, name: "plugin_list", arguments: {} }, { postMessage() {} });
    expect(posted).toEqual([]);
  });
});
