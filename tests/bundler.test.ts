/**
 * Smoke-test generated `.tid` JavaScript bundles: strip the TW header and execute
 * the body in a minimal sandbox (same idea as syncadaptor tests, shared across plugins).
 */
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
  /** Export keys that must be functions when `$tw.browser` is true */
  browserExportKeys: string[];
};

/** Generated widget modules to validate; add entries as new esbuild outputs land here. */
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
    tidFile: "tiddly-editor.tid",
    browserExportKeys: ["tiddly-editor", "tiddly-title-editor"],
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

    it("does not export widget entries when $tw.browser is false", () => {
      const exports = evalWidgetBundle(body, {
        browser: false,
        Tiddler: class {},
        utils: {
          each: () => {},
          stringifyDate: () => "",
          stringifyList: () => "",
          formatDateString: () => "",
        },
        rootWidget: { dispatchEvent: () => {} },
      });
      expect(Object.keys(exports)).toHaveLength(0);
    });
  });
}
