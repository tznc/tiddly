import fs from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const GENERATED_TIDDLERS = path.join(process.cwd(), "src/wiki/.generated/template/tiddlers");
const PUBLIC_WIKI_INDEX = path.join(process.cwd(), "public/wiki/index.html");

function stripTidHeader(source: string): string {
  const blank = source.indexOf("\n\n");
  return blank === -1 ? source : source.slice(blank + 2);
}

function stubWidgetRequire() {
  return (id: string) => {
    if (id === "$:/core/modules/widgets/widget.js") {
      function Widget(this: unknown) {}
      Widget.prototype = {
        initialise() {},
        computeAttributes: () => ({}),
        getAttribute: () => undefined,
        refreshChildren: () => false,
        refreshSelf() {},
        render() {},
        execute() {},
      };
      return { widget: Widget };
    }
    throw new Error(`unexpected require ${id}`);
  };
}

type WidgetBundleCase = {
  tidFile: string;
  browserExportKeys: string[];
};

const widgetBundleCases: WidgetBundleCase[] = [
  {
    tidFile: "tiddly-trash.tid",
    browserExportKeys: ["action-movetotrash", "tiddly-trash-manager"],
  },
  {
    tidFile: "tiddly-shell.tid",
    browserExportKeys: ["tiddly-header", "tiddly-journal-manager"],
  },
  {
    tidFile: "tiddly-cmdk.tid",
    browserExportKeys: ["tiddly-cmdk"],
  },
  {
    tidFile: "tiddly-tag-editor.tid",
    browserExportKeys: ["tiddly-tag-editor"],
  },
  {
    tidFile: "tiddly-graph.tid",
    browserExportKeys: ["tiddly-graph-manager", "tiddly-graph-page"],
  },
  {
    tidFile: "tiddly-home.tid",
    browserExportKeys: ["tiddly-notes-home-widget", "tiddly-home-grid"],
  },
  {
    tidFile: "tiddly-all.tid",
    browserExportKeys: ["tiddly-all-manager"],
  },
  {
    tidFile: "tiddly-reminders.tid",
    browserExportKeys: ["tiddly-reminders-manager", "action-createreminder"],
  },
  {
    tidFile: "tiddly-history.tid",
    browserExportKeys: ["tiddly-history-button"],
  },
  {
    tidFile: "tiddly-bullets.tid",
    browserExportKeys: ["tiddly-bullets-outline"],
  },
  {
    tidFile: "tiddly-calendar.tid",
    browserExportKeys: ["tiddly-calendar-page"],
  },
  {
    tidFile: "tiddly-zettelkasten.tid",
    browserExportKeys: [
      "action-newzettel",
      "action-addtozettelkasten",
      "action-cyclezetteltype",
      "action-randomzettel",
      "tiddly-zettelkasten-manager",
      "tiddly-zettelkasten-home-widget",
    ],
  },
  {
    tidFile: "tiddly-tree.tid",
    browserExportKeys: ["tiddly-tree-page"],
  },
  {
    tidFile: "tiddly-workflows.tid",
    browserExportKeys: ["tiddly-workflows-page"],
  },
];

function evalWidgetBundle(
  source: string,
  $tw: {
    browser: boolean;
    Tiddler: new (...args: unknown[]) => unknown;
    utils: {
      each: () => void;
      stringifyDate: () => string;
      stringifyList: () => string;
      formatDateString: () => string;
    };
    rootWidget: { dispatchEvent: () => void };
  },
): Record<string, unknown> {
  const exports: Record<string, unknown> = {};
  const require = stubWidgetRequire();
  const moduleFn = new Function("exports", "require", "$tw", source);
  moduleFn(exports, require, $tw);
  return exports;
}

for (const { tidFile, browserExportKeys } of widgetBundleCases) {
  describe(`bundler: ${tidFile}`, () => {
    let body = "";
    beforeAll(async () => {
      const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, tidFile), "utf8");
      body = stripTidHeader(raw);
    });

    it("exports expected modules when $tw.browser is true", () => {
      const exports = evalWidgetBundle(body, {
        browser: true,
        Tiddler: class {
          constructor(..._parts: unknown[]) {}
        },
        utils: {
          each: () => {},
          stringifyDate: () => "",
          stringifyList: () => "",
          formatDateString: () => "",
        },
        rootWidget: { dispatchEvent: () => {} },
      });
      for (const key of browserExportKeys) {
        expect(typeof exports[key]).toBe("function");
      }
    });
  });
}

describe("bundler: tiddly-editor plugin pack", () => {
  let tiddlers: Record<string, Record<string, string>> = {};

  beforeAll(async () => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, "tiddly-editor.tid"), "utf8");
    const body = stripTidHeader(raw);
    const parsed = JSON.parse(body) as { tiddlers: Record<string, Record<string, string>> };
    tiddlers = parsed.tiddlers;
  });

  it("contains plugin.info-derived metadata and widget module", () => {
    expect(tiddlers["$:/plugins/tiddly-editor/widgets"]).toBeDefined();
    expect(tiddlers["$:/plugins/tiddly-editor/widgets"]["module-type"]).toBe("widget");
  });

  it("does not require standalone stylesheet tiddler", () => {
    expect(tiddlers["$:/plugins/tiddly-editor/styles"]).toBeUndefined();
  });

  it("prioritizes editor template filters before core defaults", () => {
    const editFilter = tiddlers["$:/plugins/tiddly-editor/EditTemplateBodyFilter"];
    const viewFilter = tiddlers["$:/plugins/tiddly-editor/ViewTemplateBodyFilter"];
    expect(editFilter).toBeDefined();
    expect(viewFilter).toBeDefined();
    // Must reference a member of the respective $:/tags/{Edit,View}TemplateBodyFilter cascade
    // (the .../default catch-all) — list-before only takes effect against titles that share
    // the tag being sorted; pointing at $:/core/ui/{Edit,View}Template/body (a different tag
    // entirely) is silently ignored, letting the catch-all win the cascade before our filter.
    expect(editFilter["list-before"]).toBe("$:/config/EditTemplateBodyFilters/default");
    expect(viewFilter["list-before"]).toBe("$:/config/ViewTemplateBodyFilters/default");
  });

  it("keeps editor template filters routed to editor body tiddlers", () => {
    const editFilter = tiddlers["$:/plugins/tiddly-editor/EditTemplateBodyFilter"];
    const viewFilter = tiddlers["$:/plugins/tiddly-editor/ViewTemplateBodyFilter"];
    expect(editFilter.text).toContain("$:/plugins/tiddly-editor/EditTemplateBody");
    expect(viewFilter.text).toContain("$:/plugins/tiddly-editor/ViewTemplateBody");
  });
});

describe("bundler: built wiki html includes tiddly-editor runtime assets", () => {
  let html = "";

  beforeAll(async () => {
    html = await fs.readFile(PUBLIC_WIKI_INDEX, "utf8");
  });

  it("contains the editor plugin tiddler, widget module, and edit template override", () => {
    expect(html).toContain('"title":"$:/plugins/tiddly-editor"');
    expect(html).toContain('"title":"$:/plugins/tiddly-editor/widgets"');
    expect(html).toContain('"module-type":"widget"');
    expect(html).toContain('"title":"$:/core/ui/EditTemplate/body"');
    expect(html).toContain('\\u003C$tiddly-editor tiddler=\\u003C\\u003CcurrentTiddler>>/>');
  });
});

describe("bundler: tiddly-theme plugin pack", () => {
  let tiddlers: Record<string, Record<string, string>> = {};

  beforeAll(async () => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, "tiddly-theme.tid"), "utf8");
    const body = stripTidHeader(raw);
    const parsed = JSON.parse(body) as { tiddlers: Record<string, Record<string, string>> };
    tiddlers = parsed.tiddlers;
  });

  it("includes base stylesheet with explicit css metadata", () => {
    const base = tiddlers["$:/themes/tiddly-theme/base"];
    expect(base).toBeDefined();
    expect((base.tags ?? "").split(/\s+/)).toContain("$:/tags/Stylesheet");
    expect(base.type).toBe("text/css");
  });

  it("embeds the design system fonts, so the offline app renders Figtree, Gabarito and DM Mono", () => {
    const fonts = tiddlers["$:/themes/tiddly-theme/fonts"];
    expect(fonts).toBeDefined();
    expect((fonts.tags ?? "").split(/\s+/)).toContain("$:/tags/Stylesheet");
    expect(fonts.type).toBe("text/css");
    for (const family of ["Figtree Variable", "Gabarito Variable", "DM Mono"]) {
      expect(fonts.text).toContain(`font-family: '${family}'`);
    }
    expect(fonts.text).toContain("url(data:font/woff2;base64,");
    expect(fonts.text).not.toContain("./files/");
  });
});

describe("bundler: Tiddly palette", () => {
  const dictionary = (text: string) =>
    new Map(text.split("\n").filter((line) => line.includes(":")).map((line) => {
      const i = line.indexOf(":");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()] as const;
    }));
  let tiddlers = new Map<string, Record<string, string>>();
  let vanillaKeys: string[] = [];

  beforeAll(async () => {
    const html = await fs.readFile(PUBLIC_WIKI_INDEX, "utf8");
    for (const [, json] of html.matchAll(/<script class="tiddlywiki-tiddler-store" type="application\/json">([\s\S]*?)<\/script>/g)) {
      for (const tiddler of JSON.parse(json) as Record<string, string>[]) tiddlers.set(tiddler.title, tiddler);
    }
    const vanilla = await fs.readFile(path.join(process.cwd(), "node_modules/tiddlywiki/core/palettes/Vanilla.tid"), "utf8");
    vanillaKeys = [...dictionary(stripTidHeader(vanilla)).keys()];
  });

  it("selects the Tiddly palette", () => {
    expect(tiddlers.get("$:/palette")?.text).toBe("$:/palettes/Tiddly");
  });

  it("maps every Vanilla colour onto the theme variables, so TiddlyWiki follows light and dark mode", () => {
    const palette = tiddlers.get("$:/palettes/Tiddly");
    expect(palette?.tags).toBe("$:/tags/Palette");
    expect(palette?.type).toBe("application/x-tiddler-dictionary");
    const colours = dictionary(palette?.text ?? "");
    expect(vanillaKeys.filter((key) => !colours.has(key))).toEqual([]);
    expect([...colours.values()].filter((value) => /#[0-9a-f]{3,8}\b/i.test(value))).toEqual([]);
    expect(colours.get("background")).toBe("var(--card)");
    expect(colours.get("page-background")).toBe("var(--background)");
    expect(colours.get("foreground")).toBe("var(--foreground)");
    expect(colours.get("tiddler-title-foreground")).toBe("var(--foreground)");
    expect(colours.get("primary")).toBe("var(--primary)");
  });
});
