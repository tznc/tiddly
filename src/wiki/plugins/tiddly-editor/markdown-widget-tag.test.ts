// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { TAG } from "./markdown-widget";

type Node = { type: string; tag?: string; text?: string; children?: Node[] };
type Tw = {
  preloadTiddlers: { title: string; text: string }[];
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: { parseText(type: string, text: string): { tree: Node[] } };
};

let tw: Tw;

const APP_MARKDOWN_CONFIG = ["renderWikiText", "renderWikiTextPragma"].map((name) => {
  const file = path.join(__dirname, `../../template/tiddlers/$__config_markdown_${name}.tid`);
  return { title: `$:/config/markdown/${name}`, text: readFileSync(file, "utf8").split("\n\n")[1].trim() };
});

beforeAll(async () => {
  tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = APP_MARKDOWN_CONFIG;
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

const elementsWithoutMarkdownWrappers = (type: string, text: string): string[] => {
  const walk = (node: Node): string[] => {
    const inner = (node.children ?? []).flatMap(walk);
    if (node.type === "text") return node.text?.trim() ? [node.text] : [];
    return node.tag === "div" || node.tag === "p" ? inner : [node.tag ?? node.type, ...inner];
  };
  return tw.wiki.parseText(type, text).tree.flatMap(walk);
};

const SYNTAX_PIECES = [
  '"',
  "'",
  "`",
  "[[",
  "]]",
  "{{",
  "}}",
  "{{{",
  "}}}",
  "<",
  ">",
  "/>",
  "=",
  " ",
  "\n",
  "\\",
].concat([
  "x",
  "*",
  "_",
  "$",
  "!!",
  ":",
  "e",
  "&quot;",
  "<<m>>",
  "<$button>",
  "](u)",
  "![",
  "%%",
  "~~",
  "^^",
  ",,",
  "//",
]);

describe("the check for a plugin's tag", () => {
  it("accepts only lines that TiddlyWiki reads as the plugin's widget and nothing else", () => {
    let seed = 1;
    const pick = (count: number) => (seed = (seed * 48271) % 2147483647) % count;
    const some = () => Array.from({ length: pick(5) }, () => SYNTAX_PIECES[pick(SYNTAX_PIECES.length)]).join("");
    const forms = [
      () => `a="${some()}"`,
      () => `b='${some()}'`,
      () => `c={{${some()}}}`,
      () => `d={{{${some()}}}}`,
      () => `f=${some()}`,
      some,
    ];
    let accepted = 0;
    for (let i = 0; i < 20000; i++) {
      const line = `<$user-books ${Array.from({ length: 1 + pick(3) }, () => forms[pick(forms.length)]()).join(" ")}/>`;
      if (!TAG.test(line)) continue;
      accepted++;
      for (const type of ["text/vnd.tiddlywiki", "text/x-markdown"]) {
        expect(elementsWithoutMarkdownWrappers(type, line), line).toEqual(["$user-books"]);
      }
    }
    expect(accepted).toBeGreaterThan(1000);
  });
});
