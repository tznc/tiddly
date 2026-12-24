import { createRequire } from "node:module";
import { act } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as kit from "../tiddly-ui/kit";
import { describeValue, type FrameTw, startFrame } from "./frame";
import { buildWorkshopPack, widgetName, type WorkshopDraft } from "./pack";
import type { FrameMessage, RenderMessage } from "./protocol";

type Tw = FrameTw & {
  modules: { titles: Record<string, object> };
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: { getTiddlerText(title: string): string | undefined; addTiddler(fields: object): void };
};

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

describe("workshop frame", () => {
  let tw: Tw;
  let sent: FrameMessage[] = [];
  let run = 0;

  const show = async (source: string, options: Partial<RenderMessage> & { draft?: Partial<WorkshopDraft> } = {}) => {
    const { draft: extra, ...message } = options;
    const draft = { slug: "demo", name: "Demo", description: "", source, sidebar: false, assets: [], ...extra };
    sent = [];
    const data: RenderMessage = {
      type: "tiddly:workshop-render",
      run: ++run,
      pack: buildWorkshopPack(draft),
      widget: widgetName("demo"),
      notes: [],
      reset: false,
      dark: false,
      ...message,
    };
    act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: window })));
    await settle();
  };
  const page = () => document.querySelector("main") as HTMLElement;
  const logs = () => sent.flatMap((message) => (message.type === "tiddly:workshop-log" ? [message] : []));

  beforeAll(async () => {
    vi.stubGlobal("window", undefined);
    tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    vi.unstubAllGlobals();
    const { execute } = tw.modules;
    tw.modules.execute = (title) =>
      title === "$:/plugins/tiddly-ui/kit.js" ? { ...kit } : execute.call(tw.modules, title);
    tw.modules.titles["$:/plugins/tiddly-ui/kit.js"] = {};
    vi.stubGlobal("$tw", tw);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "<div id='wiki'>The whole wiki</div>";
    vi.spyOn(window, "postMessage").mockImplementation(((message: FrameMessage) => void sent.push(message)) as never);
    startFrame(window as never, tw);
  }, 60_000);

  beforeEach(() => settle());

  it("says it is ready and hides the wiki's own page", () => {
    expect(sent[0]).toEqual({ type: "tiddly:workshop-ready" });
    expect(document.getElementById("wiki")?.style.display).toBe("none");
  });

  it("shows the plugin, then swaps in an edit without a reload", async () => {
    await show("export default () => <h1>One</h1>;");
    expect(page().textContent).toBe("One");
    expect(sent.at(-1)).toEqual({ type: "tiddly:workshop-rendered", run });
    await show("export default () => <h1>Two</h1>;");
    expect(page().textContent).toBe("Two");
    expect(page().querySelectorAll("h1")).toHaveLength(1);
  });

  it("gives the plugin the sample notes, reports what it saves, and keeps it until a reset", async () => {
    const source = `export default ({ wiki }) => <>
      <output>{wiki.filter("[tag[Book]sort[title]]").join(", ")}</output>
      <button onClick={() => wiki.save({ title: "Emma", tags: ["Book"] })}>Add</button>
      <button onClick={() => wiki.open("Dune")}>Open</button></>;`;
    const notes = [{ title: "Dune", tags: "Book" }];
    await show(source, { notes, reset: true });
    expect(page().querySelector("output")?.textContent).toBe("Dune");
    expect(logs()).toEqual([]);

    const [add, open] = page().querySelectorAll("button");
    act(() => add.click());
    await settle();
    expect(page().querySelector("output")?.textContent).toBe("Dune, Emma");
    expect(logs().map(({ text }) => text)).toEqual(["Saved “Emma”."]);
    act(() => open.click());
    expect(logs().at(-1)?.text).toContain("Opens “Dune”");

    await show(source, { notes });
    expect(page().querySelector("output")?.textContent).toBe("Dune, Emma");
    await show(source, { notes, reset: true });
    expect(page().querySelector("output")?.textContent).toBe("Dune");
  });

  it("forwards console output and errors from the plugin", async () => {
    await show(`console.log("count", 2, { a: 1 });
export default () => { throw new Error("no such list"); };`);
    expect(logs()).toContainEqual(expect.objectContaining({ level: "log", text: 'count 2 {"a":1}' }));
    expect(logs().some(({ level, text }) => level === "error" && text.includes("no such list"))).toBe(true);
    expect(page().textContent).toContain("no such list");
  });

  it("reports an error thrown while the module loads, and recovers on the next edit", async () => {
    await show('throw new Error("at load"); export default () => <b>never</b>;');
    expect(logs()).toEqual([expect.objectContaining({ level: "error", text: "Error: at load" })]);
    expect(page().textContent).toBe("");
    await show("export default () => <b>back</b>;");
    expect(page().textContent).toBe("back");
  });

  it("drops the files an edit removed", async () => {
    const css = { name: "look.css", type: "text/css", text: "b{color:red}" };
    await show("export default () => <b>x</b>;", { draft: { assets: [css] } });
    expect(tw.wiki.getTiddlerText("$:/plugins/user/demo/assets/look.css")).toBe(css.text);
    await show("export default () => <b>x</b>;");
    expect(tw.wiki.getTiddlerText("$:/plugins/user/demo/assets/look.css")).toBeUndefined();
    expect(tw.wiki.getTiddlerText("$:/plugins/user/demo/styles/look.css")).toBeUndefined();
  });

  it("ignores messages that do not come from the workshop", async () => {
    await show("export default () => <b>mine</b>;");
    const other = document.createElement("iframe");
    document.body.append(other);
    const data = { type: "tiddly:workshop-render", run: 99 };
    window.dispatchEvent(new MessageEvent("message", { data, source: other.contentWindow }));
    expect(page().textContent).toBe("mine");
  });
});

describe("describeValue", () => {
  it("never throws, whatever a plugin logs", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    const hostile = {
      toJSON() {
        throw new Error("no");
      },
      toString() {
        throw new Error("no");
      },
    };
    const values = [undefined, null, 1n, Symbol("s"), () => 1, loop, hostile, Object.create(null), new Error(""), NaN];
    for (const value of values) expect(describeValue(value)).toEqual(expect.any(String));
    expect(describeValue({ a: 1 })).toBe('{"a":1}');
    expect(describeValue(new TypeError("bad"))).toBe("TypeError: bad");
  });
});
