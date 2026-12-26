/**
 * The Org editor's highlighting language. orga 5.0.0 throws on a heading that starts with a task
 * keyword and no space after it ("* TODO", "* TODOS"), which typing any task passes through. The
 * highlighter colours no keyword, so it reads each heading's first letter as a ".", and orga
 * finds none. The note itself is untouched.
 */
import { org } from "@orgajs/cm-lang";

// The replacement keeps the length, so every position stays where it was.
const hideKeywords = (text: string): string =>
  text.replace(/^(\*+[ \t]+)(\p{L})/gmu, (_, stars: string, letter: string) => stars + ".".repeat(letter.length));

const build = () => {
  const support = org();
  const { parser } = support.language;
  const createParse = parser.createParse.bind(parser);
  parser.createParse = (input, fragments, ranges) => {
    const text = hideKeywords(input.read(0, input.length));
    const masked: typeof input = {
      length: input.length,
      lineChunks: false,
      chunk: (from) => text.slice(from),
      read: (from, to) => text.slice(from, to),
    };
    return createParse(masked, fragments, ranges);
  };
  return support;
};

let language: ReturnType<typeof org> | undefined;

/** Built once: every `org()` has the same parser, so each further change would add to the last. */
export const orgLanguage = () => (language ??= build());
