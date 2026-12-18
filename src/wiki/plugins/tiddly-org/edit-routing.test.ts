// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

type Tw = {
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    renderTiddler(type: string, title: string, options?: object): string;
  };
};

/** Reads a template `.tid` (header lines, blank line, body) into tiddler fields. */
const templateTiddler = (file: string): Record<string, string> => {
  const raw = readFileSync(
    path.join(__dirname, "../../template/tiddlers", file),
    "utf8",
  );
  const split = raw.indexOf("\n\n");
  const fields: Record<string, string> = { text: raw.slice(split + 2) };
  for (const line of raw.slice(0, split).split("\n")) {
    const colon = line.indexOf(": ");
    fields[line.slice(0, colon)] = line.slice(colon + 2);
  }
  return fields;
};

describe("edit template routing for text/x-org", () => {
  let tw: Tw;
  beforeAll(async () => {
    tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    tw.wiki.addTiddler(templateTiddler("$__core_ui_EditTemplate_body.tid"));
    tw.wiki.addTiddler(
      templateTiddler("$__plugins_tiddly-org_EditTemplateBody.tid"),
    );
    tw.wiki.addTiddler(
      templateTiddler("$__plugins_tiddly-org_ui_ButtonEditSource.tid"),
    );
  });

  const editBody = (fields: Record<string, string>) => {
    tw.wiki.addTiddler({
      title: "Draft of 'Doc'",
      "draft.of": "Doc",
      ...fields,
    });
    return tw.wiki.renderTiddler("text/html", "$:/core/ui/EditTemplate/body", {
      variables: { currentTiddler: "Draft of 'Doc'" },
    });
  };

  it("edits Org tiddlers as source text, never in the rich editor", () => {
    const html = editBody({ type: "text/x-org", text: "* TODO Plan" });
    expect(html).toContain('class="tc-edit-texteditor tiddly-org-source"');
    expect(html).toContain("* TODO Plan");
    expect(html).not.toContain("tiddly-editor");
  });

  it("keeps the rich editor for wikitext", () => {
    expect(editBody({ text: "Hello" })).toContain("tiddly-editor");
  });

  it("shows an edit-source toolbar button on Org tiddlers only", () => {
    const button = (fields: Record<string, string>) => {
      tw.wiki.addTiddler({ title: "Doc", ...fields });
      return tw.wiki.renderTiddler(
        "text/html",
        "$:/plugins/tiddly-org/ui/ButtonEditSource",
        { variables: { currentTiddler: "Doc" } },
      );
    };
    expect(button({ type: "text/x-org", text: "* A" })).toContain(
      'aria-label="Edit Org source"',
    );
    expect(button({ type: "text/vnd.tiddlywiki", text: "A" })).not.toContain(
      "<button",
    );
  });
});
