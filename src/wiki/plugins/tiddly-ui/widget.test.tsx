import { createRequire } from "node:module";
import { act, useEffect, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as kit from "./kit";
import type { PluginWiki } from "./widget";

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

  it("tries a stopped component again when a note changes, without remounting a healthy one", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let text = "not json";
    const mounted = vi.fn();
    const widget = mountWidget(
      ({ wiki }) => {
        useEffect(mounted, []);
        return <p>{JSON.parse(String(wiki.get("Books")?.text))[0]}</p>;
      },
      { getTiddler: () => ({ fields: { text } }) },
    );
    act(() => void widget.refresh({ Other: true }));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "This plugin stopped. Fix the note it reads, then try again.",
    );
    for (const next of ['["Dune"]', '["Emma"]']) {
      text = next;
      act(() => void widget.refresh({ Books: true }));
    }
    expect(document.body.textContent).toBe("Emma");
    expect(mounted).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it("tries again from the button, with no note changed", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let isBroken = true;
    mountWidget(() => {
      if (isBroken) throw new Error("offline");
      return <p>Back</p>;
    }, {});
    isBroken = false;
    const button = document.querySelector("button");
    expect(button?.textContent).toBe("Try again");
    act(() => button?.click());
    expect(document.body.textContent).toBe("Back");
    log.mockRestore();
  });

  it("does not run a stopped component again when a note that it never read changes", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let tries = 0;
    const widget = mountWidget(
      ({ wiki }) => {
        tries += 1;
        throw new Error(String(wiki.get("Books")));
      },
      { getTiddler: () => undefined },
    );
    const before = tries;
    const button = document.querySelector("button");
    for (let i = 0; i < 5; i++) act(() => void widget.refresh({ Log: true }));
    expect(tries).toBe(before);
    expect(document.querySelector("button")).toBe(button);
    log.mockRestore();
  });

  it("tries a stopped component again when its filter finds a new note", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let books: string[] = [];
    const widget = mountWidget(({ wiki }) => <p>{wiki.filter("[tag[Book]]")[0].toUpperCase()}</p>, {
      filterTiddlers: () => books,
    });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    books = ["Dune"];
    act(() => void widget.refresh({ Dune: true }));
    expect(document.body.textContent).toBe("DUNE");
    log.mockRestore();
  });

  it("does not take the focus when it stops later, after the button had helped", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let isBroken = true;
    const widget = mountWidget(() => {
      if (isBroken) throw new Error("offline");
      return <p>Back</p>;
    }, {});
    isBroken = false;
    act(() => document.querySelector("button")?.click());
    isBroken = true;
    act(() => void widget.refresh({ Other: true }));
    expect(document.querySelector("button")).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
    log.mockRestore();
  });

  it("keeps the focus on the button when the component stops again", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mountWidget(() => {
      throw new Error("offline");
    }, {});
    act(() => document.querySelector("button")?.click());
    expect(document.activeElement?.textContent).toBe("Try again");
    log.mockRestore();
  });

  it("does not retry by itself a component that saves and then stops, which would never end", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("$tw", { Tiddler: class {} });
    const addTiddler = vi.fn();
    const widget = mountWidget(
      ({ wiki }) => {
        const [isSaved, setSaved] = useState(false);
        useEffect(() => {
          wiki.save({ title: "Log" });
          setSaved(true);
        }, [wiki]);
        if (isSaved) throw new Error("after saving");
        return null;
      },
      { getTiddler: () => undefined, getCreationFields: () => ({}), getModificationFields: () => ({}), addTiddler },
    );
    for (let i = 0; i < 5; i++) act(() => void widget.refresh({ Log: true }));
    expect(addTiddler.mock.calls.length).toBeLessThanOrEqual(2);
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

  it("keeps numbers and true or false in fields, so a toggle and a counter go on working", () => {
    const tiddlers: Record<string, { fields: Record<string, unknown> }> = {};
    vi.stubGlobal("$tw", {
      Tiddler: class {
        fields: Record<string, unknown>;
        constructor(...parts: ({ fields?: object } | undefined)[]) {
          this.fields = Object.assign({}, ...parts.map((part) => part?.fields ?? part));
        }
      },
    });
    let view: PluginWiki | undefined;
    mountWidget(
      ({ wiki }) => {
        view = wiki;
        return null;
      },
      {
        getTiddler: (title: string) => tiddlers[title],
        addTiddler: (tiddler: { fields: { title: string } }) => (tiddlers[tiddler.fields.title] = tiddler),
        getCreationFields: () => ({}),
        getModificationFields: () => ({}),
      },
    );
    const click = () => {
      const milk = view?.get("Milk");
      view?.save({ title: "Milk", done: !milk?.done, count: Number(milk?.count ?? 0) + 1 });
    };
    click();
    expect(view?.get("Milk")).toMatchObject({ done: true, count: 1 });
    click();
    expect(view?.get("Milk")).toMatchObject({ done: false, count: 2 });
  });

  it("saves numbers, true or false, objects, arrays and dates as text that the wiki can show", async () => {
    vi.stubGlobal("window", undefined);
    const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    vi.unstubAllGlobals();
    vi.stubGlobal("$tw", tw);
    const due = new Date(Date.UTC(2026, 0, 2));
    mountWidget(
      ({ wiki }) => (
        <button
          onClick={() => {
            wiki.save({ title: "Tally", text: 1 });
            wiki.save({ title: "Flag", text: false });
            wiki.save({ title: "Book", text: { pages: 3 }, read: false, tags: ["Sci fi"], created: due });
            wiki.save({ title: "Names", text: ["a"] });
            wiki.save({ title: "Pages", text: [{ n: 1 }] });
            wiki.save({ title: "Day", text: due });
            wiki.save({ title: "Years", tags: [2024, undefined, "Sci fi"], list: [true, { n: 1 }], scores: [1, 2] });
          }}
        >
          Save
        </button>
      ),
      tw.wiki,
    );
    act(() => document.querySelector("button")?.click());
    expect(tw.wiki.renderTiddler("text/plain", "Tally")).toBe("1");
    expect(tw.wiki.renderTiddler("text/plain", "Flag")).toBe("false");
    expect(tw.wiki.getTiddler("Book").fields).toMatchObject({
      text: '{"pages":3}',
      read: false,
      tags: ["Sci fi"],
      created: due,
    });
    expect(tw.wiki.renderTiddler("text/plain", "Names")).toBe('["a"]');
    expect(tw.wiki.renderTiddler("text/plain", "Pages")).toBe('[{"n":1}]');
    expect(tw.wiki.renderTiddler("text/plain", "Day")).toBe("2026-01-02T00:00:00.000Z");
    expect(tw.wiki.getTiddler("Years").fields).toMatchObject({
      tags: ["2024", "Sci fi"],
      list: ["true", '{"n":1}'],
      scores: [1, 2],
    });
  }, 60_000);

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

  describe("in an export, which has no browser", () => {
    let tw: ReturnType<typeof boot>;
    const boot = () => createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
    beforeAll(async () => {
      vi.stubGlobal("window", undefined);
      tw = boot();
      tw.boot.argv = ["--version"];
      await new Promise<void>((resolve) => tw.boot.boot(resolve));
      vi.unstubAllGlobals();
      for (const title of ["Dune", "Emma"]) tw.wiki.addTiddler({ title, tags: "Book" });
      tw.wiki.addTiddler({ title: "$:/plugins/user/demo/assets/unit.txt", text: "books" });
    }, 60_000);

    type Exported = Parameters<typeof kit.widget>[1]["exportMarkdown"];
    const html = (exportMarkdown?: Exported, text = 'A <$user-demo tag="Book"/> Z', format = "") => {
      const View = Object.assign(() => <p>Live</p>, { exportMarkdown });
      const { widget: Core } = tw.modules.execute("$:/core/modules/widgets/widget.js");
      const root = tw.wiki.makeWidget(tw.wiki.parseText("text/vnd.tiddlywiki", text), {
        document: tw.fakeDocument,
        variables: format ? { "tiddly-export-format": format } : {},
      });
      root.widgetClasses["user-demo"] = kit.widget(Core, View, "$:/plugins/user/demo/assets/");
      const page = tw.fakeDocument.createElement("div");
      root.render(page, null);
      return page.innerHTML as string;
    };
    const books: Exported = ({ wiki, attributes, assets }) => {
      const titles = wiki.filter(`[tag[${attributes.tag}]]`);
      return `**${titles.length} ${assets["unit.txt"]}**: ${titles.map((title) => String(wiki.get(title)?.title)).join(", ")}`;
    };

    it("leaves nothing of a plugin that says nothing about exports", () => {
      expect(html()).toBe("<p>A  Z</p>");
      expect(html(() => " ")).toBe("<p>A  Z</p>");
    });

    it("writes the Markdown that the plugin gives", () => {
      expect(html(books, undefined, "markdown")).toContain(
        '<div data-export-markdown="yes">**2 books**: Dune, Emma</div>',
      );
      expect(html(() => "''Books''")).toBe("<p>A <p><strong>Books</strong></p> Z</p>");
      expect(html(() => '<div class="markdown">\n\n* Dune\n\n</div>')).toBe("<p>A <ul><li>Dune</li></ul> Z</p>");
    });

    it("says so when the plugin fails, also when it tries to save a note", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const saves: Exported = ({ wiki }) => (wiki as unknown as PluginWiki).save({ title: "Dune" }) as never;
      expect(html(saves, undefined, "markdown")).toContain("`&lt;$user-demo/&gt;` could not be exported.");
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it("does not export itself again inside its own text", () => {
      expect(html(() => "Once <$user-demo/>").match(/Once/g)).toHaveLength(1);
    });
  });
});
