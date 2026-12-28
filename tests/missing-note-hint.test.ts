// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const HINT = "$:/language/MissingTiddler/Hint";

type Node = { textContent: string; tag?: string; children?: Node[] };
type Widget = { children: Widget[]; message?: string; dispatchMessage?(event: object): void };
type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
  fakeDocument: { createElement(tag: string): Node };
  wiki: {
    makeTranscludeWidget(
      title: string,
      options: object,
    ): Widget & {
      render(parent: Node, next: null): void;
      addEventListener(type: string, listener: (event: { tiddlerTitle: string }) => void): void;
    };
  };
};

const file = path.join(__dirname, "../src/wiki/template/tiddlers/$__language_MissingTiddler_Hint.tid");

let tw: Tw;

beforeAll(async () => {
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  const source = readFileSync(file, "utf8");
  tw.preloadTiddlers = [{ title: HINT, text: source.slice(source.indexOf("\n\n") + 2).trim() }];
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

const find = (node: Node, tag: string): Node[] => [
  ...(node.tag === tag ? [node] : []),
  ...(node.children ?? []).flatMap((child) => find(child, tag)),
];
const findButton = (widget: Widget): Widget | undefined =>
  widget.message ? widget : widget.children.map(findButton).find(Boolean);

const showMissing = (title: string) => {
  const widget = tw.wiki.makeTranscludeWidget("$:/core/ui/ViewTemplate/body/default", {
    document: tw.fakeDocument,
    parseAsInline: false,
    variables: { currentTiddler: title },
  });
  const parent = tw.fakeDocument.createElement("div");
  widget.render(parent, null);
  return { widget, parent };
};

describe("the hint for a note that does not exist", () => {
  it.each(["Order wood", `a "b" 'c' [[d]] <$button>e</$button> {{f}} <<g>> &amp; ]] }}`])(
    "names %s as text",
    (title) => {
      const { parent } = showMissing(title);
      expect(parent.textContent).toBe(`There is no note called “${title}” yet. Create it`);
      expect(find(parent, "button").map((button) => button.textContent)).toEqual(["Create it"]);
    },
  );

  it("opens the editor for that title", () => {
    const { widget } = showMissing("Order wood");
    const edited: string[] = [];
    widget.addEventListener("tm-edit-tiddler", (event) => edited.push(event.tiddlerTitle));
    findButton(widget)?.dispatchMessage?.({});
    expect(edited).toEqual(["Order wood"]);
  });
});
