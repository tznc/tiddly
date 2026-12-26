import { createRequire } from "node:module";
import { act, useEffect, useState } from "react";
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
    // Each save comes back to the widget as a change.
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
      wiki: { filterTiddlers: () => Object.keys(files), getTiddler: (title: string) => ({ fields: files[title] }) },
    });
    act(() => widget.render(document.body, null));
    expect(assets).toEqual({
      "logo.png": "data:image/png;base64,iVBORw==",
      "icon.svg": "data:image/svg+xml,%3Csvg%20fill%3D%22%23f00%22%2F%3E",
      "books.json": '["Dune"]',
    });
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
