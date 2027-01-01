import { createRequire } from "node:module";
import { act } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as kit from "../tiddly-ui/kit";
import { describeValue, type FrameTw, startFrame } from "./frame";
import { buildWorkshopPack, CODE_LINE, widgetName, type WorkshopDraft } from "./pack";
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
      firstLine: CODE_LINE,
      attributes: "",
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
      title === "$:/plugins/tiddly-app-ui/kit.js" ? { ...kit } : execute.call(tw.modules, title);
    tw.modules.titles["$:/plugins/tiddly-app-ui/kit.js"] = {};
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

  it("lets the plugin load nothing from the network, and says what it stopped", async () => {
    const policies = [...document.querySelectorAll<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')];
    expect(policies.map(({ content }) => content)).toEqual([
      "default-src 'unsafe-inline' 'unsafe-eval' data: blob:; font-src 'self' data:",
    ]);
    await show("export default () => <p>One</p>;");
    const blocked = (blockedURI: string) =>
      document.dispatchEvent(Object.assign(new Event("securitypolicyviolation"), { blockedURI }));
    blocked("https://api.example.com/books");
    blocked("https://api.example.com/books");
    blocked("inline");
    expect(logs()).toMatchObject([
      { level: "warn", text: "The preview blocked https://api.example.com/books. “Allow network” lets it load." },
    ]);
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

  it("says where a web link goes instead of following it", async () => {
    await show('export default () => <a href="https://books.invalid/dune">the publisher</a>;');
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => void page().querySelector("a")?.dispatchEvent(click));
    expect(click.defaultPrevented).toBe(true);
    expect(logs().map(({ text }) => text)).toEqual([
      "Opens https://books.invalid/dune in your browser. The preview stays on this plugin.",
    ]);
  });

  it("forwards console output and errors from the plugin", async () => {
    await show(`console.log("count", 2, { a: 1 });
export default () => { throw new Error("no such list"); };`);
    expect(logs()).toContainEqual(expect.objectContaining({ level: "log", text: 'count 2 {"a":1}' }));
    expect(logs().some(({ level, text }) => level === "error" && text.includes("no such list"))).toBe(true);
    expect(page().textContent).toContain("no such list");
  });

  it("says the plugin failed when a component throws, in the first render or later", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await show('export default () => { throw new Error("every time"); };');
    expect(sent).toContainEqual({ type: "tiddly:workshop-failed", run, reason: "crash" });
    await show(`import { useState } from "react";
      export default () => { const [list, set] = useState([]); return <button onClick={() => set(null)}>{list.length}</button>; };`);
    expect(sent).not.toContainEqual(expect.objectContaining({ type: "tiddly:workshop-failed" }));
    act(() => page().querySelector("button")?.click());
    expect(sent).toContainEqual({ type: "tiddly:workshop-failed", run, reason: "crash" });
  });

  it("reports an error thrown while the module loads, and recovers on the next edit", async () => {
    await show('throw new Error("at load"); export default () => <b>never</b>;');
    expect(logs()).toEqual([expect.objectContaining({ level: "error", text: "Error: at load (line 1)" })]);
    expect(page().querySelector('[role="alert"]')?.textContent).toBe("This plugin did not start. Error: at load");
    expect(sent).toContainEqual({ type: "tiddly:workshop-failed", run, reason: "load" });
    await show("export default () => <b>back</b>;");
    expect(page().textContent).toBe("back");
  });

  it("names the line of an error in the code, also in one from a click or a timer", async () => {
    await show(`const late = () => { throw new Error("late"); };
setTimeout(late, 1);
document.addEventListener("click", () => {
  throw new Error("clicked");
});
export default () => <button>Go</button>;`);
    expect(logs().map(({ text }) => text)).toEqual(["Error: late (line 1)"]);
    act(() => page().querySelector("button")?.click());
    expect(logs().at(-1)?.text).toBe("Error: clicked (line 4)");
  });

  it("ends the timers and listeners of the old code with the next edit", async () => {
    await show(`setInterval(() => console.log("tick"), 5);
const frame = () => { console.log("frame"); requestAnimationFrame(frame); };
frame();
const again = () => { console.log("again"); setTimeout(again, 5); };
again();
document.addEventListener("scroll", () => console.log("scrolled"));
export default () => null;`);
    document.dispatchEvent(new Event("scroll"));
    const texts = logs().map(({ text }) => text);
    for (const text of ["tick", "frame", "again", "scrolled"]) expect(texts).toContain(text);

    await show("export default () => null;");
    await settle();
    document.dispatchEvent(new Event("scroll"));
    expect(logs()).toEqual([]);
  });

  it("still removes a listener that the plugin takes away itself", async () => {
    await show(`const log = () => console.log("resized");
document.addEventListener("scroll", log);
document.removeEventListener("scroll", log);
export default () => null;`);
    document.dispatchEvent(new Event("scroll"));
    expect(logs()).toEqual([]);
  });

  it("does not take the keyboard before the user has used the preview", async () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const field = "export default () => <input autoFocus />;";
    await show(field);
    expect(document.activeElement).toBe(document.body);
    act(() => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    act(() => page().querySelector("input")?.focus());
    expect(document.activeElement).toBe(page().querySelector("input"));
    focus.mockRestore();
  });

  it("gives the plugin the attributes from the settings", async () => {
    await show("export default ({ attributes }) => <b>{attributes.tag}</b>;", { attributes: 'tag="Book"' });
    expect(page().textContent).toBe("Book");
  });

  it("drops the files an edit removed", async () => {
    const css = { name: "look.css", type: "text/css", text: "b{color:red}" };
    await show("export default () => <b>x</b>;", { draft: { assets: [css] } });
    expect(tw.wiki.getTiddlerText("$:/plugins/user/demo/assets/look.css")).toBe(css.text);
    await show("export default () => <b>x</b>;");
    expect(tw.wiki.getTiddlerText("$:/plugins/user/demo/assets/look.css")).toBeUndefined();
    expect(tw.wiki.getTiddlerText("$:/plugins/user/demo/styles/look.css")).toBeUndefined();
  });

  it("runs the plugin once for each edit, and again when it saves as it appears", async () => {
    const source = `import { useEffect } from "react";
export default ({ wiki }) => {
  console.log("rendered", wiki.filter("[tag[Book]]").length);
  useEffect(() => { if (!wiki.get("Ulysses")) wiki.save({ title: "Ulysses", tags: ["Book"] }); }, []);
  return <b>x</b>;
};`;
    const notes = [{ title: "Dune", tags: "Book" }];
    const rendered = () => logs().flatMap(({ text }) => (text.startsWith("rendered") ? [text] : []));
    await show(source, { notes, reset: true });
    expect(rendered()).toEqual(["rendered 1", "rendered 2"]);
    await show(source, { notes });
    expect(rendered()).toEqual(["rendered 2"]);
    await show("export default () => { console.log('rendered'); return null; };", { notes, reset: true });
    expect(rendered()).toEqual(["rendered"]);
  });

  it("lets the preview scroll to content below the pane", async () => {
    expect(page().style.overflow).toBe("auto");
    expect(page().style.height).toBe("100vh");
    expect(page().style.boxSizing).toBe("border-box");
  });

  it("says that a plugin ran but shows nothing", async () => {
    const hint = "Your plugin ran but shows nothing. Check that it returns something.";
    const checked = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)));
    await show("export default function Books() { <p>hi</p>; }");
    await checked();
    expect(page().textContent).toBe(hint);
    await show("export default () => <ul>{[].map((t) => <li key={t}>{t}</li>)}</ul>;");
    await checked();
    expect(page().textContent).toBe(hint);
    await show("export default () => <p>hi</p>;");
    await checked();
    expect(page().textContent).toBe("hi");
    await show(`import { useEffect, useState } from "react";
export default () => {
  const [text, set] = useState("");
  useEffect(() => void setTimeout(() => set("loaded"), 800), []);
  return <p>{text}</p>;
};`);
    await checked();
    expect(page().textContent).toBe(hint);
    await checked();
    expect(page().textContent).toBe("loaded");
  });

  it("warns that a dialog does not show, instead of doing nothing without a word", async () => {
    await show(`export default () => <button onClick={() => {
  alert("Hi");
  console.log(String(confirm("Sure?")), String(prompt("Name?")));
}}>Ask</button>;`);
    act(() => page().querySelector("button")?.click());
    expect(logs().map(({ level, text }) => `${level}: ${text}`)).toEqual([
      "warn: alert() shows no dialog in the preview.",
      "warn: confirm() shows no dialog in the preview. It returns false.",
      "warn: prompt() shows no dialog in the preview. It returns null.",
      "log: false null",
    ]);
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
    expect(describeValue(new Map([["a", 1]]))).toBe('Map [["a",1]]');
    expect(describeValue(new Set([1, 2]))).toBe("Set [1,2]");
    expect(describeValue(/x+/g)).toBe("/x+/g");
    expect(describeValue(new TypeError("bad"))).toBe("TypeError: bad");
  });
});
