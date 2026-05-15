import fs from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const GENERATED_TIDDLERS = path.join(process.cwd(), "src/wiki/.generated/template/tiddlers");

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
});

describe("bundler: tiddly-theme plugin pack", () => {
  let tiddlers: Record<string, Record<string, string>> = {};

  beforeAll(async () => {
    const raw = await fs.readFile(path.join(GENERATED_TIDDLERS, "tiddly-theme.tid"), "utf8");
    const body = stripTidHeader(raw);
    const parsed = JSON.parse(body) as { tiddlers: Record<string, Record<string, string>> };
    tiddlers = parsed.tiddlers;
  });

  it("includes shadcn stylesheet with explicit css metadata", () => {
    const shadcn = tiddlers["$:/themes/tiddly-theme/shadcn-tailwind"];
    expect(shadcn).toBeDefined();
    expect((shadcn.tags ?? "").split(/\s+/)).toContain("$:/tags/Stylesheet");
    expect(shadcn.type).toBe("text/css");
  });
});
