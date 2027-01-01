import fs from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { STYLE_TAG, TIDDLY_THEME } from "../src/themes/contract";

const GENERATED_TIDDLERS = path.join(process.cwd(), "src/wiki/.generated/template/tiddlers");
const PUBLIC_WIKI_INDEX = path.join(process.cwd(), "public/wiki/index.html");

function stripTidHeader(source: string): string {
  const blank = source.indexOf("\n\n");
  return blank === -1 ? source : source.slice(blank + 2);
}

async function readGeneratedModuleFromLooseTidOrPack(title: string): Promise<string> {
  for (const name of await fs.readdir(GENERATED_TIDDLERS)) {
    if (!name.endsWith(".tid")) continue;
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, name), "utf8");
    const body = stripTidHeader(raw);
    if (raw.startsWith(`title: ${title}\n`)) return body;
    if (/^plugin-type: /m.test(raw.slice(0, raw.indexOf("\n\n")))) {
      const inner = (JSON.parse(body) as { tiddlers: Record<string, { text?: string }> }).tiddlers[title];
      if (inner) return inner.text ?? "";
    }
  }
  throw new Error(`generated module not found: ${title}`);
}

function stubWidgetRequire() {
  return (id: string) => {
    if (id === "$:/core/modules/widgets/widget.js") {
      function Widget(this: unknown) {}
      Widget.prototype = {
        document: globalThis.document,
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
    return requireReact(id);
  };
}

const SHARED_REACT = "$:/plugins/tauri-shim/react.js";
const sharedReact: Record<string, unknown> = {};

const requireReact = (id: string): unknown => {
  if (id === SHARED_REACT) return sharedReact;
  throw new Error(`unexpected require ${id}`);
};

beforeAll(async () => {
  new Function("exports", await readGeneratedModuleFromLooseTidOrPack(SHARED_REACT))(sharedReact);
});

describe("bundler: shared React", () => {
  it("builds one react-dom into the page, and no development copy", async () => {
    const html = await fs.readFile(PUBLIC_WIKI_INDEX, "utf8");
    expect(html.match(/rendererPackageName:\s*\\*["'`]react-dom/g)).toHaveLength(1);
    expect(html).not.toContain("validateDOMNesting");
  });

  it("builds one focus stack for the layers, besides Excalidraw's older one", async () => {
    const html = await fs.readFile(PUBLIC_WIKI_INDEX, "utf8");
    expect(html.match(/focusScope\.autoFocusOnMount/g)).toHaveLength(2);
  });

  it("ships it outside every plugin pack, so no plugin setting can turn it off", async () => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, "tauri-shim-react.tid"), "utf8");
    expect(raw).toMatch(/^title: \$:\/plugins\/tauri-shim\/react\.js\n.*\nmodule-type: library\n\n/);
    expect(Object.keys(sharedReact).slice(0, 4)).toEqual([
      "react",
      "react/jsx-runtime",
      "react-dom",
      "react-dom/client",
    ]);
  });
});

type WidgetBundleCase = {
  moduleTitle: string;
  browserExportKeys: string[];
};

const widgetBundleCases: WidgetBundleCase[] = [
  {
    moduleTitle: "$:/plugins/tiddly-trash/trash.js",
    browserExportKeys: ["action-movetotrash", "tiddly-trash-manager"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-shell/widgets",
    browserExportKeys: [
      "tiddly-header",
      "tiddly-ai-actions",
      "tiddly-agent-board",
      "tiddly-agent-dock",
      "tiddly-org-off-notice",
    ],
  },
  {
    moduleTitle: "$:/plugins/tiddly-board/board.js",
    browserExportKeys: ["tiddly-board"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-cmdk/cmdk.js",
    browserExportKeys: ["tiddly-cmdk"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-tag-editor/tag-editor.js",
    browserExportKeys: ["tiddly-tag-editor"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-graph/graph.js",
    browserExportKeys: ["tiddly-graph-manager", "tiddly-graph-page"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-dashboard/dashboard.js",
    browserExportKeys: ["action-new-dashboard", "tiddly-notes-home-widget", "tiddly-dashboard", "tiddly-home-grid"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-all/all.js",
    browserExportKeys: ["tiddly-all-manager"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-reminders/reminders.js",
    browserExportKeys: ["tiddly-reminders-manager", "action-createreminder", "action-new-reminder"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-history/history.js",
    browserExportKeys: ["tiddly-history-button"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-collab/collab.js",
    browserExportKeys: ["tiddly-collab-share", "tiddly-collab-presence", "tiddly-collab-editing"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-docs/docs.js",
    browserExportKeys: ["tiddly-docs-export-button", "tiddly-docs-preview"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-srs/review.js",
    browserExportKeys: ["tiddly-srs-review", "tiddly-srs-home"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-cite/cite.js",
    browserExportKeys: ["tiddly-cite"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-cite/bibliography.js",
    browserExportKeys: ["tiddly-bibliography"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-org/macro-widget.js",
    browserExportKeys: ["org-macro", "org-macro-value"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-bullets/bullets.js",
    browserExportKeys: ["tiddly-bullets-outline"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-calendar/calendar.js",
    browserExportKeys: ["tiddly-calendar-page"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-journal/journal.js",
    browserExportKeys: ["tiddly-journal-page", "tiddly-journal-manager"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-zettelkasten/zettelkasten.js",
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
    moduleTitle: "$:/plugins/tiddly-org/org.js",
    browserExportKeys: [
      "action-settodo",
      "action-cyclepriority",
      "tiddly-org-agenda",
      "tiddly-org-today",
      "org-cookie",
      "org-link",
    ],
  },
  {
    moduleTitle: "$:/plugins/tiddly-org/org-editor.js",
    browserExportKeys: ["org-source-editor"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-tree/tree.js",
    browserExportKeys: ["tiddly-tree-board"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-browser/browser.js",
    browserExportKeys: ["tiddly-browser-pane"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-canvas/canvas.js",
    browserExportKeys: ["tiddly-canvas-pane"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-pdf/viewer.js",
    browserExportKeys: ["tiddly-pdf-viewer", "action-pdf-open-beside"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-excalidraw/excalidraw.js",
    browserExportKeys: ["excalidraw"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-workflows/workflows.js",
    browserExportKeys: ["tiddly-workflows-page"],
  },
  {
    moduleTitle: "$:/plugins/tiddly-workshop/workshop.js",
    browserExportKeys: ["tiddly-workshop"],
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
    modules: { execute: () => unknown };
    hooks: { addHook: () => void };
    Wiki: { parsers: object };
    wiki: {
      addTiddler: () => void;
      addEventListener: () => void;
      getTiddler: () => undefined;
      getTiddlerList: () => string[];
    };
  },
): Record<string, unknown> {
  const exports: Record<string, unknown> = {};
  const require = stubWidgetRequire();
  const moduleFn = new Function("exports", "require", "$tw", source);
  moduleFn(exports, require, $tw);
  return exports;
}

for (const { moduleTitle, browserExportKeys } of widgetBundleCases) {
  describe(`bundler: ${moduleTitle}`, () => {
    let body = "";
    beforeAll(async () => {
      body = await readGeneratedModuleFromLooseTidOrPack(moduleTitle);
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
        modules: { execute: () => ({ navigator: { prototype: {} }, "action-confirm": { prototype: {} } }) },
        hooks: { addHook: () => {} },
        Wiki: { parsers: {} },
        wiki: {
          addTiddler: () => {},
          addEventListener: () => {},
          getTiddler: () => undefined,
          getTiddlerList: () => [],
        },
      });
      for (const key of browserExportKeys) {
        expect(typeof exports[key]).toBe("function");
      }
    });
  });
}

describe("bundler: tiddly-pdf", () => {
  it("ships pdf.js as a library module and its worker as text", async () => {
    const pdfjs = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-pdf/pdfjs.js");
    const module: { exports: Record<string, unknown> } = { exports: {} };
    new Function("exports", "module", pdfjs)(module.exports, module);
    expect(typeof module.exports.getDocument).toBe("function");
    expect(await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-pdf/pdf.worker.js")).toContain(
      "WorkerMessageHandler",
    );
    const pdfLib = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-pdf/pdf-lib.js");
    const lib: { exports: Record<string, unknown> } = { exports: {} };
    new Function("exports", "module", pdfLib)(lib.exports, lib);
    expect(typeof (lib.exports.PDFDocument as { load?: unknown })?.load).toBe("function");
    const gc = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-pdf/snapshot-gc.js");
    const gcExports: Record<string, unknown> = {};
    new Function("exports", "$tw", gc)(gcExports, { browser: true });
    expect(gcExports.name).toBe("tiddly-pdf-snapshot-gc");
    expect(typeof gcExports.startup).toBe("function");
  });
});

describe("bundler: tiddly-org note type", () => {
  it("is packed in the plugin, so New offers it only with Org-mode on", async () => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, "tiddly-org.plugin.tid"), "utf8");
    const { tiddlers } = JSON.parse(stripTidHeader(raw)) as { tiddlers: Record<string, Record<string, string>> };
    expect(tiddlers["$:/plugins/tiddly-org/note-types/org"]?.tags).toBe("$:/tags/tiddly/note-type");
  });
});

describe("bundler: tiddly-org macro library pack", () => {
  it("ships the built-in Org macros as shadow tiddlers", async () => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, "tiddly-org-macros.plugin.tid"), "utf8");
    const { tiddlers } = JSON.parse(stripTidHeader(raw)) as { tiddlers: Record<string, Record<string, string>> };
    for (const name of ["title", "author", "date", "time", "modification-time", "property", "keyword", "n"]) {
      expect(tiddlers[`$:/org-macros/${name}`]?.tags).toBe("$:/tags/Macro/Org");
    }
  });
});

describe("bundler: tiddly-editor plugin pack", () => {
  let tiddlers: Record<string, Record<string, string>> = {};

  beforeAll(async () => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, "tiddly-editor.plugin.tid"), "utf8");
    const body = stripTidHeader(raw);
    const parsed = JSON.parse(body) as { tiddlers: Record<string, Record<string, string>> };
    tiddlers = parsed.tiddlers;
  });

  it("contains plugin.info-derived metadata and widget module", () => {
    expect(tiddlers["$:/plugins/tiddly-editor/widgets"]).toBeDefined();
    expect(tiddlers["$:/plugins/tiddly-editor/widgets"]["module-type"]).toBe("widget");
  });

  it("ships the relinker that keeps links to a renamed note", () => {
    expect(tiddlers["$:/plugins/tiddly-editor/link-relinker.js"]["module-type"]).toBe("relinker");
  });

  it("ships the relinker that keeps a renamed note's tree cards", () => {
    expect(tiddlers["$:/plugins/tiddly-editor/tree-relinker.js"]["module-type"]).toBe("relinker");
  });

  it("ships the startup module that shows ![[Title]] in the read view", () => {
    expect(tiddlers["$:/plugins/tiddly-editor/markdown-read-embed.js"]["module-type"]).toBe("startup");
  });

  it("ships the module that reads old Markdown links to notes", () => {
    expect(tiddlers["$:/plugins/tiddly-editor/note-links.js"]["module-type"]).toBe("startup");
  });

  it("ships the Markdown storage save transform", () => {
    const transform = tiddlers["$:/plugins/tiddly-editor/markdown-storage.js"];
    expect(transform["module-type"]).toBe("tiddly-save-transform");
    expect(transform.text).toContain("transform");
  });

  it("does not require standalone stylesheet tiddler", () => {
    expect(tiddlers["$:/plugins/tiddly-editor/styles"]).toBeUndefined();
  });

  it("prioritizes editor template filters before core defaults", () => {
    const editFilter = tiddlers["$:/plugins/tiddly-editor/EditTemplateBodyFilter"];
    const viewFilter = tiddlers["$:/plugins/tiddly-editor/ViewTemplateBodyFilter"];
    expect(editFilter).toBeDefined();
    expect(viewFilter).toBeDefined();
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
    expect(html).toContain('\\"$:/plugins/tiddly-editor/widgets\\":{');
    expect(html).toContain('"module-type":"widget"');
    expect(html).toContain('"title":"$:/core/ui/EditTemplate/body"');
    expect(html).toContain("\\u003C$tiddly-editor tiddler=\\u003C\\u003CcurrentTiddler>>/>");
  });
});

describe("bundler: tiddly-theme plugin pack", () => {
  let tiddlers: Record<string, Record<string, string>> = {};
  let header = "";

  beforeAll(async () => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, "tiddly-theme.tid"), "utf8");
    header = raw.slice(0, raw.indexOf("\n\n"));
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

  it("declares both color schemes and ships each Tiddly style as a theme style tiddler", () => {
    expect(header).toContain("tiddly-color-schemes: light dark");
    for (const style of TIDDLY_THEME.styles) {
      const tiddler = tiddlers[style.title];
      expect(tiddler).toBeDefined();
      expect(tiddler.tags).toBe(STYLE_TAG);
      expect(tiddler.caption).toBe(style.caption);
    }
  });
});

/* The app layout stays when the user picks another theme, so nothing it needs may ship in the Tiddly theme. */
describe("bundler: tiddly-layout plugin pack", () => {
  const read = async (file: string) => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, file), "utf8");
    return (JSON.parse(stripTidHeader(raw)) as { tiddlers: Record<string, Record<string, string>> }).tiddlers;
  };
  let tiddlers: Record<string, Record<string, string>> = {};

  beforeAll(async () => {
    tiddlers = await read("tiddly-layout.tid");
  });

  it("ships the Tailwind build and the shell's styles, which the theme leaves out", async () => {
    const app = tiddlers["$:/plugins/tiddly-layout/app"];
    expect(app.tags).toBe("$:/tags/Stylesheet");
    expect(app.text).toContain("@layer utilities");
    expect(app.text).toContain(".tb-search");
    const theme = await read("tiddly-theme.tid");
    expect(theme["$:/themes/tiddly-theme/base"].text).not.toContain("@layer utilities");
    expect(theme["$:/core/ui/PageTemplate"]).toBeUndefined();
  });

  it("embeds the design system fonts, so the offline app renders Figtree, Gabarito and DM Mono", () => {
    const fonts = tiddlers["$:/plugins/tiddly-layout/fonts"];
    expect(fonts).toBeDefined();
    expect((fonts.tags ?? "").split(/\s+/)).toContain("$:/tags/Stylesheet");
    expect(fonts.type).toBe("text/css");
    for (const family of ["Figtree Variable", "Gabarito Variable", "DM Mono"]) {
      expect(fonts.text).toContain(`font-family: '${family}'`);
    }
    expect(fonts.text).toContain("url(data:font/woff2;base64,");
    expect(fonts.text).not.toContain("./files/");
  });

  it("imports TiddlyWiki's global macros in the page template, so $:/ControlPanel can render its tabs", () => {
    const pageTemplate = tiddlers["$:/core/ui/PageTemplate"];
    expect(pageTemplate).toBeDefined();
    expect(pageTemplate.text).toContain("\\import [subfilter{$:/core/config/GlobalImportFilter}]");
  });
});

/* Values write -- as \-\-, because TiddlyWiki reads them as wikitext, where -- becomes a dash. */
describe("bundler: Tiddly palette", () => {
  const dictionary = (text: string) =>
    new Map(
      text
        .split("\n")
        .filter((line) => line.includes(":"))
        .map((line) => {
          const i = line.indexOf(":");
          return [line.slice(0, i).trim(), line.slice(i + 1).trim()] as const;
        }),
    );
  let tiddlers = new Map<string, Record<string, string>>();
  let vanillaKeys: string[] = [];

  beforeAll(async () => {
    const html = await fs.readFile(PUBLIC_WIKI_INDEX, "utf8");
    for (const [, json] of html.matchAll(
      /<script class="tiddlywiki-tiddler-store" type="application\/json">([\s\S]*?)<\/script>/g,
    )) {
      for (const tiddler of JSON.parse(json) as Record<string, string>[]) tiddlers.set(tiddler.title, tiddler);
    }
    const vanilla = await fs.readFile(
      path.join(process.cwd(), "node_modules/tiddlywiki/core/palettes/Vanilla.tid"),
      "utf8",
    );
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
    expect(colours.get("background")).toBe("var(\\-\\-card)");
    expect(colours.get("page-background")).toBe("var(\\-\\-background)");
    expect(colours.get("foreground")).toBe("var(\\-\\-foreground)");
    expect(colours.get("tiddler-title-foreground")).toBe("var(\\-\\-foreground)");
    expect(colours.get("primary")).toBe("var(\\-\\-primary)");
  });
});

describe("bundler: tiddly-srs cloze wikirule", () => {
  it("renders {{c1::text}} as a span holding the text", async () => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tauri-shim/cloze-rule.js");
    const rule: Record<string, unknown> = {};
    const tw = { utils: { entityDecode: (entity: string) => (entity === "&lt;" ? "<" : entity) } };
    new Function("exports", "$tw", source)(rule, tw);
    expect(rule.name).toBe("tiddlycloze");
    expect(rule.types).toEqual({ inline: true, block: true });

    const self = {
      is: { inline: true },
      parser: {
        pos: 0,
        source: "The {{c1::mitochondria::organelle}} works",
        sourceLength: 41,
        inlineRules: [],
        blockRules: [],
        parseInlineRun() {
          return [{ type: "text", text: this.source.slice(this.pos) }];
        },
      },
      matchRegExp: /x/,
      match: [] as unknown as RegExpExecArray,
    };
    (rule.init as (parser: { pos: number }) => void).call(self, self.parser);
    self.matchRegExp.lastIndex = 0;
    self.match = self.matchRegExp.exec(self.parser.source)!;
    const [node] = (rule.parse as () => Array<Record<string, unknown>>).call(self);
    expect(self.parser.pos).toBe("The {{c1::mitochondria::organelle}}".length);
    expect(node).toMatchObject({
      tag: "span",
      attributes: { class: { value: "tiddly-cloze" }, title: { value: "organelle" } },
      children: [{ type: "text", text: "mitochondria" }],
    });

    self.matchRegExp.lastIndex = 0;
    self.match = self.matchRegExp.exec("{{c1::a::b &lt; c}}")!;
    const [encoded] = (rule.parse as () => Array<Record<string, unknown>>).call(self);
    expect(encoded).toMatchObject({ attributes: { title: { value: "b < c" } } });
  });
});

describe("bundler: tiddly-org macro wikirule", () => {
  const ruleFor = async (source: string) => {
    const rule: Record<string, unknown> = {};
    new Function("exports", await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-org/macro-rule.js"))(rule);
    const wiki = {
      filterTiddlers: (filter: string) => (filter.includes("tag[") ? ["$:/org-macros/greet"] : []),
      getTiddler: () => ({ fields: { text: "Hello $1" } }),
      getGlobalCache: (_name: string, init: () => unknown) => init(),
    };
    const self = { is: { inline: true }, parser: { pos: 0, source, wiki } };
    (rule.init as (parser: unknown) => void).call(self, self.parser);
    return { rule, self, at: (rule.findNextMatch as (pos: number) => number | undefined).call(self, 0) };
  };

  it("turns {{{greet(a, b\\, c)}}} into an org-macro widget", async () => {
    const { rule, self, at } = await ruleFor("Say {{{greet(a, b\\, c)}}}!");
    expect(rule.name).toBe("orgmacro");
    expect(rule.types).toEqual({ inline: true, block: true });
    expect(at).toBe(4);
    const [node] = (rule.parse as () => Array<Record<string, unknown>>).call(self);
    expect(node).toMatchObject({
      type: "org-macro",
      attributes: { name: { value: "greet" }, args: { value: '["a","b, c"]' } },
    });
    expect(self.parser.pos).toBe("Say {{{greet(a, b\\, c)}}}".length);
  });
});

describe("bundler: tiddly-cite wikirule", () => {
  const parseWith = async (text: string) => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-cite/cite-rule.js");
    const rule: Record<string, unknown> = {};
    new Function("exports", source)(rule);
    const self = { parser: { pos: 0 }, matchRegExp: /x/, match: [] as unknown as RegExpExecArray };
    (rule.init as (parser: { pos: number }) => void).call(self, self.parser);
    self.matchRegExp.lastIndex = 0;
    self.match = self.matchRegExp.exec(text)!;
    const nodes = (rule.parse as () => Array<Record<string, unknown>>).call(self);
    return { rule, self, nodes };
  };

  it("turns a Pandoc citation group into a tiddly-cite widget", async () => {
    const { rule, self, nodes } = await parseWith("As [see @smith2024, p. 12] shows");
    expect(rule.name).toBe("tiddlycite");
    expect(rule.types).toEqual({ inline: true });
    expect(self.parser.pos).toBe("As [see @smith2024, p. 12]".length);
    expect(nodes).toEqual([
      {
        type: "tiddly-cite",
        attributes: {
          source: { type: "string", value: "[see @smith2024, p. 12]" },
          items: { type: "string", value: JSON.stringify([{ key: "smith2024", prefix: "see", suffix: ", p. 12" }]) },
        },
      },
    ]);
  });

  it("leaves a bracket that cites nothing as text", async () => {
    const { nodes } = await parseWith("[foo; @bar]");
    expect(nodes).toEqual([{ type: "text", text: "[foo; @bar]" }]);
  });
});

describe("bundler: tiddly-cite reference sync", () => {
  it("is a browser startup module that listens for wiki changes", async () => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-cite/startup.js");
    const startup: Record<string, unknown> = {};
    const listeners: string[] = [];
    const wiki = {
      addEventListener: (type: string) => listeners.push(type),
      filterTiddlers: () => [],
      getTiddlerText: () => "",
    };
    const win = { addEventListener: () => {}, parent: null };
    new Function("exports", "$tw", "window", source)(startup, { browser: true, wiki }, win);
    expect(startup.name).toBe("tiddly-cite-references");
    expect(startup.platforms).toEqual(["browser"]);
    (startup.startup as () => void)();
    expect(listeners).toEqual(["change"]);
  });

  it("tells open notes to format again when the window regains focus", async () => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-cite/startup.js");
    const startup: { startup?: () => void } = {};
    const added: { title: string }[] = [];
    const wiki = {
      addEventListener() {},
      addTiddler: (fields: { title: string }) => added.push(fields),
      filterTiddlers: () => [],
    };
    const Tiddler = function (fields: object) {
      return fields;
    };
    let onMessage: (event: object) => void = () => {};
    const win = { addEventListener: (_type: string, listener: typeof onMessage) => (onMessage = listener), parent: {} };
    new Function("exports", "$tw", "window", source)(startup, { browser: true, wiki, Tiddler }, win);
    startup.startup!();
    onMessage({ source: win.parent, data: { type: "tiddly:window-focused" } });
    expect(added.map((fields) => fields.title)).toEqual(["$:/temp/tiddly-cite/library"]);
  });
});

describe("bundler: tiddly-org babel", () => {
  it("hooks postRender on core's codeblock widget at startup", async () => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-org/babel.js");
    const startup: Record<string, unknown> = {};
    const codeblock = { prototype: {} as Record<string, unknown> };
    const require = (path: string) =>
      path === "$:/core/modules/widgets/codeblock.js" ? { codeblock } : requireReact(path);
    new Function("exports", "require", "$tw", source)(startup, require, { browser: true });
    expect(startup.name).toBe("tiddly-org-babel");
    (startup.startup as () => void)();
    expect(typeof codeblock.prototype.postRender).toBe("function");
  });

  it("parses ```lang :args fences in wikitext as code blocks", async () => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-org/babel-rule.js");
    const rule: Record<string, unknown> = {};
    new Function("exports", source)(rule);
    const text = "```sh :results output\necho hi\n```\nafter";
    const self = {
      parser: { pos: 0, source: text, sourceLength: text.length },
      matchRegExp: /x/,
      match: [] as unknown as RegExpExecArray,
    };
    (rule.init as (parser: unknown) => void).call(self, self.parser);
    self.match = self.matchRegExp.exec(text)!;
    const [node] = (rule.parse as () => Array<Record<string, unknown>>).call(self);
    expect(node).toMatchObject({
      type: "codeblock",
      attributes: { code: { value: "echo hi" }, language: { value: "sh" } },
    });
    expect(text.slice(self.parser.pos)).toBe("\nafter");
  });

  it.each([
    ["````results\n<$button>x</$button>\n```\nls\n```\n````", "<$button>x</$button>\n```\nls\n```"],
    ["`````results\r\n````\r\n`````", "````"],
    ["````results\n````", ""],
  ])("keeps results in a longer fence as code %#", async (fence, code) => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-org/babel-rule.js");
    const rule: Record<string, unknown> = {};
    new Function("exports", source)(rule);
    const text = `${fence}\nafter`;
    const self = {
      parser: { pos: 0, source: text, sourceLength: text.length },
      matchRegExp: /x/,
      match: [] as unknown as RegExpExecArray,
    };
    (rule.init as (parser: unknown) => void).call(self, self.parser);
    self.match = self.matchRegExp.exec(text)!;
    expect(self.match.index).toBe(0);
    const [node] = (rule.parse as () => Array<Record<string, unknown>>).call(self);
    expect(node).toMatchObject({ attributes: { code: { value: code }, language: { value: "results" } } });
    expect(text.slice(self.parser.pos).trim()).toBe("after");
  });
});

describe("bundler: tiddly-graph layout worker", () => {
  it("ships the worker's code inside the graph module", async () => {
    const code = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-graph/graph.js");
    expect(code).toContain("new Worker(");
    expect(code).not.toContain("__GRAPH_LAYOUT_WORKER__");
  });
});

describe("bundler: tiddly-cite bibliography procedure", () => {
  it("ships <<bibliography>> as a global procedure inside the plugin", async () => {
    const macros = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-cite/macros");
    expect(macros).toContain("\\procedure bibliography(filter)");
    expect(macros).toContain("<$tiddly-bibliography filter=<<filter>>/>");
  });
});

describe("bundler: tiddly-excalidraw editor library", () => {
  const title = "$:/plugins/tiddly-excalidraw/editor.js";
  let body = "";
  let fields: Record<string, string> = {};
  beforeAll(async () => {
    body = await readGeneratedModuleFromLooseTidOrPack(title);
    const pack = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-excalidraw").catch(() => "");
    fields = pack ? (JSON.parse(pack) as { tiddlers: Record<string, Record<string, string>> }).tiddlers[title] : {};
  });

  it("is a library module, so TiddlyWiki only runs it when a drawing renders", () => {
    expect(fields["module-type"]).toBe("library");
  });

  it("inlines Excalidraw's fonts, so drawing works offline with no CDN fetch", () => {
    expect(body).not.toMatch(/["']\.\/fonts\//);
    expect(body).toContain("data:font/woff2;base64,");
  });

  it("stays within its size budget (mermaid, font-subsetting wasm and extra locales stubbed)", () => {
    expect(body.length).toBeLessThan(2_500_000);
    expect(body).not.toContain("flowchart-v2");
    const wasmSizes = [...body.matchAll(/AGFzbQ[A-Za-z0-9+/=]*/g)].map((match) => match[0].length);
    expect(
      wasmSizes.filter((size) => size > 50_000),
      "large WebAssembly (font subsetting) in the bundle",
    ).toEqual([]);
  });

  it("exports the editor and export entry points", () => {
    const noop2d = new Proxy({}, { get: (_target, key) => (key === "measureText" ? () => ({ width: 0 }) : () => {}) });
    HTMLCanvasElement.prototype.getContext = (() => noop2d) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const module = { exports: {} as Record<string, unknown> };
    new Function("module", "exports", "require", body)(module, module.exports, requireReact);
    for (const key of ["mountEditor", "renderSvg", "renderPng"]) expect(typeof module.exports[key]).toBe("function");
  });
});

describe("bundler: tiddly-excalidraw parser and templates", () => {
  const type = "application/vnd.excalidraw+json";
  let tiddlers: Record<string, Record<string, string>> = {};
  beforeAll(async () => {
    const pack = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-excalidraw");
    tiddlers = (JSON.parse(pack) as { tiddlers: Record<string, Record<string, string>> }).tiddlers;
  });

  it("parses drawing tiddlers into an <$excalidraw> widget, so {{My Diagram}} renders the drawing", () => {
    const parser = tiddlers["$:/plugins/tiddly-excalidraw/parser.js"];
    expect(parser["module-type"]).toBe("parser");
    const exports: Record<string, new (type: string, text: string) => { tree: unknown }> = {};
    new Function("exports", parser.text)(exports);
    expect(new exports[type](type, '{"elements":[]}').tree).toEqual([
      { type: "excalidraw", attributes: { text: { type: "string", value: '{"elements":[]}' } }, children: [] },
    ]);
  });

  it("routes drawing drafts to the drawing editor instead of a JSON text area", () => {
    const filter = tiddlers["$:/plugins/tiddly-excalidraw/EditTemplateBodyFilter"];
    expect(filter.tags).toBe("$:/tags/EditTemplateBodyFilter");
    expect(filter.text).toContain(`type[${type}]then[$:/plugins/tiddly-excalidraw/EditTemplateBody]`);
    expect(tiddlers["$:/plugins/tiddly-excalidraw/EditTemplateBody"].text).toContain(
      "<$excalidraw tiddler=<<currentTiddler>>",
    );
  });
});

describe("bundler: tiddly-org parser", () => {
  it("emits a text/x-org parser module that registers the .org extension", async () => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-org/org-parser.js");
    const exports: Record<string, new (type: string, text: string) => { tree: Array<{ children: unknown[] }> }> = {};
    const registered: unknown[][] = [];
    const $tw = { utils: { registerFileType: (...args: unknown[]) => registered.push(args) } };
    new Function("exports", "require", "$tw", source)(exports, stubWidgetRequire(), $tw);
    expect(registered).toEqual([["text/x-org", "utf8", ".org"]]);
    expect(new exports["text/x-org"]("text/x-org", "* Heading").tree[0].children).toHaveLength(1);
  });
});

describe("bundler: tiddly-cite settings", () => {
  it("registers a Citation settings palette command and opens on the settings event", async () => {
    const source = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-cite/settings.js");
    const startup: Record<string, unknown> = {};
    const tw: Record<string, unknown> = { browser: true };
    const listened: string[] = [];
    const win = { addEventListener: (type: string) => listened.push(type) };
    new Function("exports", "require", "$tw", "window", source)(startup, requireReact, tw, win);
    expect(startup.name).toBe("tiddly-cite-settings");
    (startup.startup as () => void)();
    const commands = tw.tiddlyCmdkCommands as { id: string; label: string }[];
    expect(commands.map((command) => command.label)).toContain("Citation settings");
    expect(listened).toContain("tiddly-cite:open-settings");
  });
});

describe("bundler: tiddly-cite text from a library", () => {
  const entry =
    'Writing {{Secret}} of //slashes// [img[x.png]] <span class="smallcaps">lee</span> ' +
    '<a href="http://example.test/lee">web</a> <a href="javascript:alert(1)">script</a>' +
    '<img src="x.png" onerror="alert(1)">';
  const clean =
    'Writing {{Secret}} of //slashes// [img[x.png]] <span class="smallcaps">lee</span> ' +
    '<a href="http://example.test/lee" target="_blank" rel="noopener noreferrer">web</a> script';

  const render = async (module: string, name: string, attributes: Record<string, string>, bridge?: unknown) => {
    const exports: Record<string, unknown> = {};
    const win = window as unknown as { __TW_TAURI_BRIDGE__?: unknown };
    win.__TW_TAURI_BRIDGE__ = bridge;
    new Function("exports", "require", "$tw", await readGeneratedModuleFromLooseTidOrPack(module))(
      exports,
      stubWidgetRequire(),
      { browser: true },
    );
    const Widget = exports[name] as { prototype: object };
    const parent = document.createElement("div");
    const widget = Object.assign(Object.create(Widget.prototype), {
      document,
      domNodes: [],
      getAttribute: (key: string, fallback?: string) => attributes[key] ?? fallback,
      getVariable: () => "Note",
      wiki: {
        filterTiddlers: () => [],
        getTiddlerText: (title: string) => (title === "Note" ? "[@lee]" : ""),
        getTiddler: (title: string) => (title === "@lee" ? { fields: { "cite-entry": entry } } : undefined),
        parseText: () => ({ tree: [] }),
      },
      makeChildWidgets() {},
      renderChildren() {},
    }) as { render(parent: Element, next: null): void };
    widget.render(parent, null);
    await new Promise((resolve) => setTimeout(resolve));
    delete win.__TW_TAURI_BRIDGE__;
    return Object.assign(parent, { widget: widget as unknown as { refresh(changed: object): boolean } });
  };
  const bibliography = "$:/plugins/tiddly-cite/bibliography.js";

  it.each([
    ["offline reference list", {}],
    ["Source panel of an @key tiddler", { entry: "@lee" }],
  ])("shows the cached entry as plain HTML in the %s", async (_, attributes) => {
    const parent = await render(bibliography, "tiddly-bibliography", attributes);
    expect(parent.querySelector(".tiddly-bibliography-entry")?.innerHTML).toBe(clean);
  });

  it("opens links of a formatted reference list and citation outside the wiki frame", async () => {
    const rendered = { citations: [entry], bibliography: [{ key: "lee", html: entry }], missing: [], warning: null };
    const bridge = { cite_render: async () => rendered };
    const list = await render(bibliography, "tiddly-bibliography", {}, bridge);
    expect(list.querySelector(".tiddly-bibliography-entry")?.innerHTML).toBe(clean);
    const attributes = { items: JSON.stringify([{ key: "lee" }]) };
    const citation = await render("$:/plugins/tiddly-cite/cite.js", "tiddly-cite", attributes, bridge);
    expect(citation.querySelector(".tiddly-cite")?.innerHTML).toBe(clean);
  });

  it.each([
    ["reference list", bibliography, "tiddly-bibliography", ".tiddly-bibliography"],
    ["citation", "$:/plugins/tiddly-cite/cite.js", "tiddly-cite", ".tiddly-cite"],
  ])("formats a shown %s again in place when the sources change", async (_, module, name, selector) => {
    let text = "before";
    const bridge = {
      cite_render: async () => ({
        citations: [text],
        bibliography: [{ key: "lee", html: text }],
        missing: [],
        warning: null,
      }),
    };
    const attributes = { items: JSON.stringify([{ key: "lee" }]) };
    const shown = await render(module, name, attributes, bridge);
    const element = shown.querySelector(selector)!;
    expect(element.textContent).toBe("before");
    text = "after";
    const win = window as unknown as { __TW_TAURI_BRIDGE__?: unknown };
    win.__TW_TAURI_BRIDGE__ = bridge;
    shown.widget.refresh({ "$:/temp/tiddly-cite/library": true });
    delete win.__TW_TAURI_BRIDGE__;
    expect(element.textContent).toBe("before");
    await vi.waitFor(() => expect(element.textContent).toBe("after"));
    expect(shown.querySelector(selector)).toBe(element);
  });

  it("keeps the newest citation when an older reply arrives last", async () => {
    const replies: ((text: string) => void)[] = [];
    const bridge = {
      cite_render: () =>
        new Promise((resolve) =>
          replies.push((text) => resolve({ citations: [text], bibliography: [], missing: [], warning: null })),
        ),
    };
    const attributes = { items: JSON.stringify([{ key: "lee" }]) };
    const shown = await render("$:/plugins/tiddly-cite/cite.js", "tiddly-cite", attributes, bridge);
    const win = window as unknown as { __TW_TAURI_BRIDGE__?: unknown };
    win.__TW_TAURI_BRIDGE__ = bridge;
    for (const count of [2, 3]) {
      shown.widget.refresh({ "$:/temp/tiddly-cite/library": true });
      await vi.waitFor(() => expect(replies).toHaveLength(count));
    }
    delete win.__TW_TAURI_BRIDGE__;
    replies[2]("new");
    await vi.waitFor(() => expect(shown.querySelector(".tiddly-cite")?.textContent).toBe("new"));
    replies[1]("old");
    await new Promise((resolve) => setTimeout(resolve));
    expect(shown.querySelector(".tiddly-cite")?.textContent).toBe("new");
  });
});

describe("bundler: tiddly-cite source panel", () => {
  it("ships the @key Source panel as a view template segment inside the plugin", async () => {
    const panel = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-cite/ViewTemplate/source");
    expect(panel).toContain("[all[current]tag[$:/tags/Reference]]");
    expect(panel).toContain("<$action-pdf-open-beside tiddler=<<pdf>>/>");
    expect(panel).toContain("<$tiddly-bibliography entry=<<reference>>/>");
  });
});

describe("bundler: tiddly-ui kit library", () => {
  const title = "$:/plugins/tiddly-ui/kit.js";
  let body = "";
  let fields: Record<string, string> = {};
  beforeAll(async () => {
    body = await readGeneratedModuleFromLooseTidOrPack(title);
    const pack = await readGeneratedModuleFromLooseTidOrPack("$:/plugins/tiddly-ui");
    fields = (JSON.parse(pack) as { tiddlers: Record<string, Record<string, string>> }).tiddlers[title];
  });

  it("is a library module that plugin widgets require", () => {
    expect(fields["module-type"]).toBe("library");
  });

  it("exports React, mount and the form components, requiring only the shared React", () => {
    const module = { exports: {} as Record<string, unknown> };
    new Function("module", "exports", "require", body)(module, module.exports, requireReact);
    for (const key of ["mount", "h", "Button", "Field", "FieldLabel", "Input", "Textarea", "NativeSelect", "Dialog"]) {
      expect(module.exports[key], key).toBeDefined();
    }
    expect((module.exports.React as { createElement?: unknown }).createElement).toBe(
      (sharedReact.react as { createElement?: unknown }).createElement,
    );
  });
});
