import fs from "node:fs/promises";
import type { Plugin } from "esbuild";

// Fixes for orga 5.0.0, applied as the parser is bundled. Without them a whole note shows as source,
// or the app freezes.
const FIXES: Record<string, [string, string][]> = {
  // advance() calls itself for every token and overflows the stack after a few hundred lines.
  // It now returns itself instead, and is called again in a loop. The overflow was also what ended
  // orga's endless loops, so throw after 1000 steps that get no further: the note shows as source.
  "parse/index.js": [
    ["let maxStaleIterations = 10;", "let maxStaleIterations = 10, far = -1, stale = 0;"],
    ["return advance();", "return advance;"],
    [
      "function advance() {",
      `function advance() {
        let result;
        do {
          result = step();
          if (lexer.now > far) { far = lexer.now; stale = 0; }
          else if (++stale > 1000) throw new Error("orga is stuck");
        } while (result === advance);
        return result;
      }
      function step() {`,
    ],
  ],
  // "//" or "**" is an empty emphasis, which hid the two characters, and
  // orga read a paragraph holding only that again and again for ever.
  "tokenize/inline/text.js": [["jump(closing);", "jump(closing); if (now().offset === valueStart.offset) return;"]],
  // Every new line's tokens copied the whole token list: a 10 000-line note froze for seconds.
  "tokenize/index.js": [["tokens = tokens.concat(tok());", "tokens.push(...tok());"]],
  // "* TODO" at the end of a line throws: the lookahead binds only to the last keyword, and the
  // tokenizer expects a space after the keyword.
  "tokenize/headline.js": [
    ["${todos.map(encodeURIComponent).join('|')}", "(?:${todos.map(encodeURIComponent).join('|')})"],
    ["(?=[ \\t])`", "(?![^ \\t\\r\\n])`"],
    ["eat('whitespaces').position.start", "(eat('whitespaces')?.position.start ?? now())"],
  ],
};

export const orgaPatch: Plugin = {
  name: "orga-patch",
  setup(build) {
    build.onLoad(
      {
        filter: /orga[\\/]dist[\\/](parse[\\/]index|tokenize[\\/](index|headline|inline[\\/]text))\.js$/,
      },
      async ({ path }) => {
        let contents = await fs.readFile(path, "utf8");
        for (const [from, to] of FIXES[path.replaceAll("\\", "/").split("/dist/")[1]]) {
          // An orga upgrade that moves this code must fail the build, not drop the fix.
          if (!contents.includes(from)) throw new Error(`orga-patch: ${from} is not in ${path}`);
          contents = contents.replaceAll(from, () => to);
        }
        return { contents, loader: "js" };
      },
    );
  },
};
