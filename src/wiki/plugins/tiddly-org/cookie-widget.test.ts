// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

type Widget = {
  render(parent: Node, next: null): void;
  refresh(changes: object): boolean;
};
type Tw = {
  boot: { argv: string[]; boot(callback: () => void): void };
  fakeDocument: Document;
  preloadTiddlers: object[];
  wiki: {
    addTiddler(fields: object): void;
    renderText(outputType: string, textType: string, text: string, options?: object): string;
    parseText(type: string, text: string): object;
    makeWidget(tree: object, options: object): Widget;
  };
};

const moduleTiddler = (file: string, title: string, moduleType: string) => ({
  title,
  type: "application/javascript",
  "module-type": moduleType,
  text: buildSync({
    entryPoints: [path.join(__dirname, file)],
    bundle: true,
    format: "cjs",
    platform: "browser",
    write: false,
    external: ["$:/core/modules/widgets/widget.js"],
  }).outputFiles[0].text,
});

const PROJECT = "Project [%]";

describe("org-cookie widget and [/] [%] rule", () => {
  let tw: Tw;
  beforeAll(async () => {
    tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.preloadTiddlers = [
      moduleTiddler("index.ts", "$:/plugins/tiddly-app-org/org.js", "widget"),
      moduleTiddler("cookie-rule.ts", "$:/plugins/tiddly-app-org/cookie-rule.js", "wikirule"),
      ...["renderWikiText", "renderWikiTextPragma"].map((name) => {
        const file = path.join(__dirname, `../../template/tiddlers/$__config_markdown_${name}.tid`);
        const [header, text] = readFileSync(file, "utf8").split(/\n\n/, 2);
        return { title: header.replace(/^title: /, "").trim(), text: text.trim() };
      }),
    ];
    const chip = readFileSync(
      path.join(__dirname, "../../template/tiddlers/$__plugins_tiddly-org_ui_TaskProgress.tid"),
      "utf8",
    );
    tw.preloadTiddlers.push({ title: "$:/plugins/tiddly-app-org/ui/TaskProgress", text: chip.split("\n\n")[1].trim() });
    tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    for (const fields of [
      {
        title: "Groceries",
        text: "- [x] milk\n- [ ] eggs\n- [x] tea\n- [ ] jam\n- [ ] oil",
      },
      { title: PROJECT, text: "No boxes." },
      { title: "Step 1", "outline-parent": PROJECT, todo: "DONE" },
      { title: "Step 2", "outline-parent": PROJECT, todo: "TODO" },
      { title: "Step 3", "outline-parent": PROJECT },
      { title: "Plain", text: "Nothing to count." },
    ])
      tw.wiki.addTiddler(fields);
  });

  const html = (text: string, currentTiddler: string) =>
    tw.wiki.renderText("text/html", "text/vnd.tiddlywiki", text, {
      variables: { currentTiddler },
    });

  it("renders the checkbox count, picking the format from a typed cookie", () => {
    expect(html("<$org-cookie/>", "Groceries")).toContain(">[2/5]</span>");
    expect(html("<$org-cookie/>", PROJECT)).toContain(">[33%]</span>");
  });

  it("says what the count beside a note's title counts", () => {
    const chip = (title: string) => html('<$transclude $tiddler="$:/plugins/tiddly-app-org/ui/TaskProgress"/>', title);
    expect(chip("Groceries")).toContain('title="2 of 5 tasks done">2/5 done</span>');
    expect(chip(PROJECT)).toContain('title="1 of 3 tasks done">33% done</span>');
  });

  it("renders nothing when there is nothing to count", () => {
    expect(html("<$org-cookie/>", "Plain")).not.toContain("<span");
  });

  it("replaces [/] and [%] typed in the text with the computed value", () => {
    expect(html("Done so far: [/] or [%]", "Groceries")).toBe(
      '<p>Done so far: <span class="tiddly-org-cookie">[2/5]</span> or <span class="tiddly-org-cookie">[40%]</span></p>',
    );
  });

  it("fills cookies in Markdown notes, but not inside code", () => {
    const out = tw.wiki.renderText("text/html", "text/x-markdown", "Done: [/] `[%]`", {
      variables: { currentTiddler: "Groceries" },
    });
    expect(out).toContain('Done: <span class="tiddly-org-cookie">[2/5]</span>');
    expect(out).toContain(">[%]</code>");
  });

  it("leaves other bracketed text and links alone", () => {
    expect(html("[[Groceries]] [ ] [x]", "Groceries")).not.toContain("tiddly-org-cookie");
  });

  it("re-renders when an outline child changes state", () => {
    const container = tw.fakeDocument.createElement("div");
    const tree = tw.wiki.parseText("text/vnd.tiddlywiki", "<$org-cookie/>");
    const widget = tw.wiki.makeWidget(tree, {
      document: tw.fakeDocument,
      variables: { currentTiddler: PROJECT },
    });
    widget.render(container, null);
    expect(container.textContent).toBe("[33%]");
    tw.wiki.addTiddler({
      title: "Step 2",
      "outline-parent": PROJECT,
      todo: "DONE",
    });
    widget.refresh({ "Step 2": { modified: true } });
    expect(container.textContent).toBe("[67%]");
  });
});
