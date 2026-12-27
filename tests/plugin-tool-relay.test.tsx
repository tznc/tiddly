import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import {
  approvePlugin,
  listPlugins,
  pluginBootState,
  pluginReview,
  setPluginDisabled,
  twGetTiddler,
  twPutTiddler,
} from "../src/lib/api";
import userEvent from "@testing-library/user-event";
import { runPluginTool, toolWiki } from "../src/wiki/template-src/plugin-tools";
import { emitEvent, resetTauriMocks, setCommandHandler } from "./setup";
import { TestWiki } from "./test-utils";

/* The shell relays the app's plugin tool calls into the wiki iframe and its answers back. */
describe("plugin tool relay", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    resetTauriMocks();
    cleanup();
  });

  it("posts a tool request into the iframe with the pending packs", async () => {
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    const frameWindow = (screen.getAllByLabelText("TiddlyWiki").at(-1) as HTMLIFrameElement).contentWindow as Window;
    const post = vi.spyOn(frameWindow, "postMessage");

    await act(async () => {
      emitEvent("plugin-tool-request", { id: 3, name: "plugin_list", arguments: { query: "inbox" } });
    });

    expect(post).toHaveBeenCalledWith(
      {
        type: "tiddly:plugin-tool",
        id: 3,
        name: "plugin_list",
        arguments: { query: "inbox" },
        context: { pending: [] },
      },
      "*",
    );
  }, 30000);

  it("sends the iframe's answer to the app, and ignores answers from other windows", async () => {
    const replies: unknown[] = [];
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.push(args);
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    const frameWindow = (screen.getAllByLabelText("TiddlyWiki").at(-1) as HTMLIFrameElement).contentWindow as Window;

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { type: "tiddly:plugin-tool-result", id: 4, error: "x" }, source: window }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "tiddly:plugin-tool-result", id: 3, result: [{ title: "$:/plugins/tiddly-inbox" }] },
          source: frameWindow,
        }),
      );
    });

    await waitFor(() =>
      expect(replies).toEqual([{ id: 3, result: [{ title: "$:/plugins/tiddly-inbox" }], error: null }]),
    );
  }, 30000);

  it("answers from the booted wiki, built-in plugins included", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const tw = toolWiki((iframeWin as unknown as { $tw: Parameters<typeof toolWiki>[0] }).$tw);

    const inbox = (
      (await runPluginTool(tw, { pending: [] }, "plugin_list", { query: "inbox" })) as unknown as {
        title: string;
        hasJavaScript: boolean;
      }[]
    ).find((plugin) => plugin.title === "$:/plugins/tiddly-inbox");
    expect(inbox?.hasJavaScript).toBe(true);
    const read = (await runPluginTool(tw, { pending: [] }, "plugin_read", {
      plugin: "$:/plugins/tiddly-inbox",
    })) as unknown as {
      tiddlers: { title: string }[];
    };
    expect(read.tiddlers.length).toBeGreaterThan(0);
    expect(tw.widgetNames()).toEqual(expect.arrayContaining(["list", "transclude", "tiddly-sidebar"]));
  }, 30000);

  it("writes a pack through the bridge so it lands on disk pending review", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const frame = iframeWin as unknown as {
      $tw: Parameters<typeof toolWiki>[0];
      __TW_TAURI_BRIDGE__: Parameters<typeof toolWiki>[1];
    };
    const tw = toolWiki(frame.$tw, frame.__TW_TAURI_BRIDGE__);

    await runPluginTool(tw, { pending: [] }, "plugin_write", { slug: "today", tiddlers: { tab: { text: "hi" } } });

    expect((await pluginBootState()).pending).toEqual(["$:/plugins/user/today"]);
  }, 30000);

  const putPack = (title: string) =>
    twPutTiddler(title, {
      type: "application/json",
      "plugin-type": "plugin",
      name: "Today",
      text: JSON.stringify({
        tiddlers: {
          [`${title}/a.js`]: { type: "application/javascript", "module-type": "widget", text: "fetch('x')" },
        },
      }),
    });

  it("adds what the scanner finds to a validation from the wiki", async () => {
    const replies = new Map<unknown, unknown>();
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.set(args?.id, args?.result);
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    const plugin = "$:/plugins/user/today";
    await putPack(plugin);
    const source = (screen.getAllByLabelText("TiddlyWiki").at(-1) as HTMLIFrameElement).contentWindow as Window;
    vi.spyOn(source, "postMessage").mockImplementation(() => {});
    const answer = (id: number, result: unknown) =>
      window.dispatchEvent(
        new MessageEvent("message", { data: { type: "tiddly:plugin-tool-result", id, result }, source }),
      );

    await act(async () => {
      emitEvent("plugin-tool-request", { id: 9, name: "plugin_validate", arguments: { plugin } });
      answer(9, { ok: true, risks: [] });
      emitEvent("plugin-tool-request", { id: 10, name: "plugin_write", arguments: { slug: "today" } });
      answer(10, { title: plugin, validation: { ok: true, risks: [] } });
      emitEvent("plugin-tool-request", {
        id: 11,
        name: "plugin_validate",
        arguments: { plugin: "$:/plugins/builtin" },
      });
      answer(11, { ok: true, risks: [] });
    });

    const risks = [{ tiddler: `${plugin}/a.js`, message: "Connect to the internet (line 1)." }];
    await waitFor(() => expect(replies.size).toBe(3));
    expect(replies.get(9)).toEqual({ ok: true, risks });
    expect(replies.get(10)).toEqual({ title: plugin, validation: { ok: true, risks } });
    expect(replies.get(11)).toEqual({
      ok: true,
      risks: [{ tiddler: "$:/plugins/builtin", message: "Not checked: this wiki has no saved copy of it." }],
    });
  }, 30000);

  it("asks the user to approve a pack and tells the agent the answer", async () => {
    const user = userEvent.setup();
    const replies: { id: number; result: unknown; error: unknown }[] = [];
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.push(args as (typeof replies)[number]);
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await putPack("$:/plugins/user/today");

    await act(async () => {
      emitEvent("plugin-tool-request", {
        id: 5,
        name: "plugin_request_enable",
        arguments: { plugin: "$:/plugins/user/today" },
      });
    });
    const review = await screen.findByRole("alertdialog", { name: "Review Today" });
    expect(await within(review).findByText("Can do these things:")).toBeTruthy();
    await user.click(within(review).getByRole("button", { name: "Approve and reload" }));

    await waitFor(() => expect(replies).toEqual([{ id: 5, result: { approved: true }, error: null }]));
    expect((await pluginBootState()).pending).toEqual([]);
  }, 30000);

  it("reviews a plugin the workshop hands over, turns it on, and ignores other windows", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    const title = "$:/plugins/user/today";
    await putPack(title);
    await setPluginDisabled(title, true);
    const frameWindow = (screen.getAllByLabelText("TiddlyWiki").at(-1) as HTMLIFrameElement).contentWindow;
    const ask = (source: Window | null, pack: string) =>
      act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", { data: { type: "tiddly:review-plugin", title: pack }, source }),
        );
      });

    await ask(window, title);
    await ask(frameWindow, "$:/plugins/tiddly-graph");
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await ask(frameWindow, title);
    const review = await screen.findByRole("alertdialog", { name: "Review Today" });
    await user.click(await within(review).findByRole("button", { name: "Approve and reload" }));
    await waitFor(async () => expect(await pluginBootState()).toMatchObject({ pending: [], disabled: [] }));
    expect((await pluginBootState()).approved.map((pack) => pack.title)).toEqual([title]);
  }, 30000);

  it("puts the running version back on a declined update, unless something else wrote the pack meanwhile", async () => {
    const user = userEvent.setup();
    const title = "$:/plugins/user/today";
    const version = (text: string) => ({
      type: "application/json",
      "plugin-type": "plugin",
      name: "Today",
      text,
    });
    const [one, two, three] = ["one", "two", "three"].map((text) => JSON.stringify({ tiddlers: { [text]: {} } }));
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await twPutTiddler(title, version(one));
    await approvePlugin(title, (await pluginReview(title)).hash);
    window.__TIDDLY_BOOT_PLUGINS__ = (await pluginBootState()).approved as Record<string, string>[];
    const source = (screen.getAllByLabelText("TiddlyWiki").at(-1) as HTMLIFrameElement).contentWindow as Window;
    const decline = async (during?: () => Promise<unknown>) => {
      await twPutTiddler(title, version(two));
      await act(async () => {
        const data = { type: "tiddly:review-plugin", title, keep: true };
        window.dispatchEvent(new MessageEvent("message", { data, source }));
      });
      const review = await screen.findByRole("alertdialog", {
        name: "Review Today",
      });
      await within(review).findByText("Details");
      await during?.();
      await user.click(within(review).getByRole("button", { name: "Not now" }));
    };

    await decline();
    await waitFor(async () => expect((await pluginBootState()).approved.map(({ text }) => text)).toEqual([one]));
    expect((await pluginBootState()).pending).toEqual([]);

    const post = vi.spyOn(source, "postMessage");
    await decline(() => twPutTiddler(title, version(three)));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect((await twGetTiddler(title))?.text).toBe(three);
    expect((await pluginBootState()).pending).toEqual([title]);
    expect(post).not.toHaveBeenCalledWith({ type: "tiddly:files-changed" }, "*");
  }, 30000);

  it("reports a declined review to the agent", async () => {
    const user = userEvent.setup();
    const replies: unknown[] = [];
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.push(args);
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await putPack("$:/plugins/user/today");

    await act(async () => {
      emitEvent("plugin-tool-request", {
        id: 6,
        name: "plugin_request_enable",
        arguments: { plugin: "$:/plugins/user/today" },
      });
    });
    const review = await screen.findByRole("alertdialog", { name: "Review Today" });
    await user.click(within(review).getByRole("button", { name: "Not now" }));

    await waitFor(() => expect(replies).toEqual([{ id: 6, result: { approved: false }, error: null }]));
  }, 30000);

  it("disables a user plugin for the agent but refuses built-in ones", async () => {
    const replies: unknown[] = [];
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.push(args);
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();

    await act(async () => {
      emitEvent("plugin-tool-request", {
        id: 7,
        name: "plugin_disable",
        arguments: { plugin: "$:/plugins/user/today", disabled: true },
      });
      emitEvent("plugin-tool-request", {
        id: 8,
        name: "plugin_disable",
        arguments: { plugin: "$:/plugins/tiddly-graph", disabled: true },
      });
    });

    await waitFor(() => expect(replies).toHaveLength(2));
    expect(replies).toContainEqual({ id: 7, result: { disabled: true }, error: null });
    expect(replies).toContainEqual({
      id: 8,
      result: null,
      error: "Agents can only turn user plugins ($:/plugins/user/...) on or off.",
    });
    expect((await listPlugins()).disabled).toEqual(["$:/plugins/user/today"]);
  }, 30000);

  it("turns a user plugin back on for the agent only after the user accepts", async () => {
    const user = userEvent.setup();
    const replies: unknown[] = [];
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.push(args);
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    const title = "$:/plugins/user/today";
    await putPack(title);
    await setPluginDisabled(title, true);
    const ask = (id: number) =>
      act(async () => {
        emitEvent("plugin-tool-request", { id, name: "plugin_disable", arguments: { plugin: title, disabled: false } });
      });
    const question = () => screen.findByRole("alertdialog", { name: "Turn on plugin Today?" });

    await ask(12);
    await user.click(within(await question()).getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(replies).toEqual([{ id: 12, result: { disabled: true }, error: null }]));
    expect((await listPlugins()).disabled).toEqual([title]);

    await ask(13);
    await question();
    await ask(14);
    expect((await listPlugins()).disabled).toEqual([title]);
    await user.click(within(await question()).getByRole("button", { name: "Turn on and reload" }));
    await waitFor(() => expect(replies).toContainEqual({ id: 13, result: { disabled: false }, error: null }));
    expect(replies).toContainEqual({ id: 14, result: null, error: "The user has not answered the last question yet." });
    expect((await listPlugins()).disabled).toEqual([]);
  }, 30000);

  it("previews a draft in a sandboxed frame and returns its screenshot", async () => {
    const replies: unknown[] = [];
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.push(args);
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await putPack("$:/plugins/user/today");

    await act(async () => {
      emitEvent("plugin-tool-request", {
        id: 9,
        name: "plugin_preview",
        arguments: { plugin: "$:/plugins/user/today", open: "Today", seed: { Today: { title: "Today", text: "hi" } } },
      });
    });
    const frame = (await screen.findByTitle("Plugin preview")) as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    const payload = JSON.parse(frame.name);
    expect(payload).toMatchObject({ id: 9, open: "Today", seed: [{ title: "Today", text: "hi" }] });
    expect(payload.packs[0].title).toBe("$:/plugins/user/today");

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "tiddly:preview-result", id: 9, png: "AAAA", errors: [], text: "hi" },
          source: frame.contentWindow,
        }),
      );
    });

    await waitFor(() =>
      expect(replies).toContainEqual({ id: 9, result: { png: "AAAA", errors: [], text: "hi" }, error: null }),
    );
    expect(screen.queryByTitle("Plugin preview")).toBeNull();
  }, 30000);

  it("searches and installs from the registry, and publishes only after the user confirms", async () => {
    const user = userEvent.setup();
    const replies: { id: number; result: unknown; error: unknown }[] = [];
    setCommandHandler("plugin_tool_reply", (args) => {
      replies.push(args as (typeof replies)[number]);
    });
    setCommandHandler("registry_search", () => [{ slug: "habits", name: "Habits" }]);
    setCommandHandler("registry_install", () => "$:/plugins/registry/habits");
    const published: unknown[] = [];
    setCommandHandler("registry_publish", (args) => {
      published.push(args);
      return { slug: "today", version: "0.0.1" };
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await putPack("$:/plugins/user/today");

    await act(async () => {
      emitEvent("plugin-tool-request", { id: 21, name: "registry_search", arguments: { query: "habit" } });
      emitEvent("plugin-tool-request", { id: 22, name: "registry_install", arguments: { slug: "habits" } });
      emitEvent("plugin-tool-request", {
        id: 23,
        name: "plugin_publish",
        arguments: { plugin: "$:/plugins/user/today" },
      });
    });
    await waitFor(() => expect(replies).toHaveLength(2));
    expect(replies).toContainEqual({ id: 21, result: [{ slug: "habits", name: "Habits" }], error: null });
    expect(replies).toContainEqual({
      id: 22,
      result: { title: "$:/plugins/registry/habits", status: "pending-review" },
      error: null,
    });

    const confirm = await screen.findByRole("alertdialog", { name: /^Publish Today/ });
    expect(published).toEqual([]);
    await user.click(within(confirm).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(replies).toContainEqual({
        id: 23,
        result: { published: true, slug: "today", version: "0.0.1" },
        error: null,
      }),
    );
  }, 30000);
});
