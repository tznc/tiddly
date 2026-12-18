// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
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

/**
 * Boots TiddlyWiki with the org templates inside a `$:/plugins/tiddly-org` pack, so they are
 * shadows as in the built wiki. Settings disables a first-party pack with TiddlyWiki's own
 * `$:/config/Plugins/Disabled/` switch, so a disabled pack's shadows never load.
 */
const bootWithOrgPack = async (disabled: boolean): Promise<Tw> => {
  const pack = "$:/plugins/tiddly-org";
  const tiddlers = Object.fromEntries(
    [
      "$__plugins_tiddly-org_EditTemplateBody.tid",
      "$__plugins_tiddly-org_ui_ButtonEditSource.tid",
    ].map((file) => {
      const fields = templateTiddler(file);
      return [fields.title, fields];
    }),
  );
  // Outside a browser the CodeMirror widget renders its <$edit-text> fallback.
  tiddlers["$:/plugins/tiddly-org/org-editor.js"] = {
    title: "$:/plugins/tiddly-org/org-editor.js",
    type: "application/javascript",
    "module-type": "widget",
    text: buildSync({
      entryPoints: [path.join(__dirname, "org-editor.ts")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
    }).outputFiles[0].text,
  };
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  (tw as Tw & { preloadTiddlers: object[] }).preloadTiddlers = [
    {
      title: pack,
      type: "application/json",
      "plugin-type": "plugin",
      text: JSON.stringify({ tiddlers }),
    },
    ...(disabled
      ? [{ title: `$:/config/Plugins/Disabled/${pack}`, text: "yes" }]
      : []),
  ];
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  tw.wiki.addTiddler(templateTiddler("$__core_ui_EditTemplate_body.tid"));
  return tw;
};

describe("edit template routing for text/x-org", () => {
  let tw: Tw;
  beforeAll(async () => {
    tw = await bootWithOrgPack(false);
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

describe("edit template routing with tiddly-org disabled in Settings", () => {
  let tw: Tw;
  beforeAll(async () => {
    tw = await bootWithOrgPack(true);
  });

  it("still edits Org drafts as plain source text", () => {
    tw.wiki.addTiddler({
      title: "Draft of 'Doc'",
      "draft.of": "Doc",
      type: "text/x-org",
      text: "* TODO Plan",
    });
    const html = tw.wiki.renderTiddler(
      "text/html",
      "$:/core/ui/EditTemplate/body",
      {
        variables: { currentTiddler: "Draft of 'Doc'" },
      },
    );
    expect(html).toMatch(
      /<textarea[^>]*class="tc-edit-texteditor"[^>]*>\* TODO Plan<\/textarea>/,
    );
    expect(html).not.toContain("tiddly-editor");
  });
});
