import { createRequire } from "node:module";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as kit from "./kit";

class Base {
  parentDomNode: Element | null = null;
  domNodes: Node[] = [];
  attributes = {};
  computeAttributes() {}
  execute() {}
}

describe("kit.widget", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  const mountWidget = (component: Parameters<typeof kit.widget>[1], wiki: object) => {
    const Widget = kit.widget(Base as never, component);
    const widget = new Widget();
    (widget as unknown as { wiki: object }).wiki = wiki;
    act(() => widget.render(document.body, null));
    return widget;
  };

  it("renders again when a tiddler changes, and unmounts on destroy", () => {
    const get = vi.fn(() => ({ fields: { text: "one" } }));
    const widget = mountWidget(({ wiki }) => <p>{String(wiki.get("Note")?.text)}</p>, { getTiddler: get });
    expect(document.body.textContent).toBe("one");
    get.mockReturnValue({ fields: { text: "two" } });
    act(() => void widget.refresh({ Note: true }));
    expect(document.body.textContent).toBe("two");
    act(() => widget.onDestroy?.());
    expect(document.body.textContent).toBe("");
  });

  it("shows the error in place when a component throws", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mountWidget(() => {
      throw new Error("no such list");
    }, {});
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("no such list");
    log.mockRestore();
  });

  it("saves only the given fields of a tiddler, with the wiki's own timestamps", () => {
    const addTiddler = vi.fn();
    vi.stubGlobal("$tw", {
      Tiddler: class {
        fields: object;
        constructor(...parts: { fields?: object }[]) {
          this.fields = Object.assign({}, ...parts.map((part) => part?.fields ?? part));
        }
      },
    });
    mountWidget(({ wiki }) => <button onClick={() => wiki.save({ title: "Dune", rating: "5" })}>Rate</button>, {
      getTiddler: () => ({ fields: { title: "Dune", text: "Sand" } }),
      getCreationFields: () => ({ created: "new" }),
      getModificationFields: () => ({ modified: "now" }),
      addTiddler,
    });
    act(() => document.querySelector("button")?.click());
    expect(addTiddler.mock.calls[0][0].fields).toEqual({
      title: "Dune",
      text: "Sand",
      rating: "5",
      created: "new",
      modified: "now",
    });
  });

  it("passes the plugin's files as URLs or text", () => {
    const files: Record<string, object> = {
      "$:/a/logo.png": { type: "image/png", text: "iVBORw==" },
      "$:/a/icon.svg": { type: "image/svg+xml", text: '<svg fill="#f00"/>' },
      "$:/a/books.json": { type: "application/json", text: '["Dune"]' },
    };
    let assets = {};
    const Widget = kit.widget(
      Base as never,
      (props) => {
        assets = props.assets;
        return null;
      },
      "$:/a/",
    );
    const widget = new Widget();
    Object.assign(widget, {
      wiki: {
        filterTiddlers: () => Object.keys(files),
        getTiddler: (title: string) => ({ fields: files[title] }),
      },
    });
    act(() => widget.render(document.body, null));
    expect(assets).toEqual({
      "logo.png": "data:image/png;base64,iVBORw==",
      "icon.svg": "data:image/svg+xml,%3Csvg%20fill%3D%22%23f00%22%2F%3E",
      "books.json": '["Dune"]',
    });
  });

  it.each(["Dialog", "Popover"] as const)("puts a parent of the %s panel in the stylesheets' scope", (name) => {
    const [Root, Content] = name === "Dialog" ? [kit.Dialog, kit.DialogContent] : [kit.Popover, kit.PopoverContent];
    const Widget = kit.widget(
      Base as never,
      () => (
        <Root open>
          <Content aria-describedby={undefined}>
            {name === "Dialog" && <kit.DialogTitle>Dune</kit.DialogTitle>}
            <p>Inside</p>
          </Content>
        </Root>
      ),
      "$:/a/",
    );
    const widget = new Widget();
    Object.assign(widget, { wiki: { filterTiddlers: () => [] } });
    act(() => widget.render(document.body, null));
    expect(document.querySelector('[role="dialog"]')?.parentElement?.closest("[data-plugin-assets]")).toHaveProperty(
      "dataset.pluginAssets",
      "$:/a/",
    );
    act(() => widget.onDestroy?.());
  });

  it("leaves a line of text in an export, which has no browser", async () => {
    vi.stubGlobal("window", undefined);
    const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    vi.unstubAllGlobals();
    const { widget: Core } = tw.modules.execute("$:/core/modules/widgets/widget.js");
    const root = tw.wiki.makeWidget(tw.wiki.parseText("text/vnd.tiddlywiki", "Before <$user-demo/> after"), {
      document: tw.fakeDocument,
    });
    root.widgetClasses["user-demo"] = kit.widget(Core, () => <p>Live</p>, "$:/plugins/user/demo/assets/");
    const page = tw.fakeDocument.createElement("div");
    root.render(page, null);
    expect(page.textContent).toBe("Before (<$user-demo/> shows only in Tiddly.) after");
  }, 60_000);
});
