/** The words of wikitext or Markdown on one line, without the marks. For previews, not for rendering. */
export function toPlainSnippet(input: string): string {
  if (!input) return "";
  return (
    input
      .replace(/\\([\[\]])/g, "$1")
      // Comments, transclusions, macros.
      .replace(/<!--[\s\S]*?-->|\{\{\{[\s\S]*?\}\}\}|\{\{[^}]*\}\}|<<[^<>]*>>/g, " ")
      .replace(/\[img[^[\]]*\[[^\]]*\]\]/g, " ")
      // Images and links: Markdown, then [ext[label|url]], then [[label|title]].
      .replace(/!?\[((?:\\[\s\S]|[^[\]\\])*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)/g, "$1")
      .replace(/\[ext\[([^|\]]*)(?:\|[^\]]*)?\]\]/g, "$1")
      .replace(/\[\[([^[\]]+?)\]\]/g, (_match, body: string) => body.split("|")[0].trim())
      // Widget and HTML tags; the text between them stays.
      .replace(/<\/?\$?[A-Za-z][\w.$-]*(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>/g, " ")
      // Whole lines: pragmas, code fences, rules, quote blocks.
      .replace(/^[ \t]*(?:\\\w.*|```.*|(?:-{3,}|\*{3,}|_{3,})[ \t]*|<<<.*)$/gm, " ")
      // Line starts: headings, quotes, lists, definitions, task boxes.
      .replace(/^[ \t]*(?:(?:!+|>+|;|:)[ \t]*|(?:#+|\*+|-|\+|\d+[.)])[ \t]+)?(?:\[[ xX]\][ \t]+)?/gm, "")
      .replace(/(?<![\w*])(\*{1,3})(?=[^\s*])(.*?[^\s*])\1(?![\w*])/g, "$2")
      .replace(/(?<![\w_])(_{1,3})(?=[^\s_])(.*?[^\s_])\1(?![\w_])/g, "$2")
      .replace(/''|`|(?<!:)\/\/+|__+|~~+/g, "")
      // The codes that the Markdown editor saves for a space, or for a letter next to a mark.
      .replace(/&(?:#(\d{1,6})|nbsp);/g, (_match, code?: string) => (code ? String.fromCodePoint(+code) : " "))
      .replace(/\s+/g, " ")
      .trim()
  );
}

const ORG_DRAWER_END = /^\s*:END:\s*$/i;
const ORG_HEADING = /^\*+(?:[ \t]+|$)/;
const ORG_LINK = /\[\[([^[\]]*)\](?:\[([^[\]]*)\])?\]/g;
const ORG_EMPHASIS = /(?<=^|[\s({'"-])([*/_=~+])(?=\S)([^\n]{1,300}?)(?<=\S)\1(?=$|[\s\-.,:;!?'")}[])/g;

/**
 * The words of Org text on one line, without the marks. `states` is the wiki's own TODO keywords.
 * The same rules as `org_words` in `src-tauri/src/app_core/org/words.rs`.
 */
export function orgSnippet(input: string, states = ""): string {
  const lines = input.split("\n").map((line) => line.replace(/\r$/, ""));
  const todo = new Set(["TODO", "DONE"]);
  const addStates = (spec: string) => {
    for (const word of spec.split(/\s+/)) todo.add(word.replace(/\(.*/, ""));
  };
  addStates(states);
  for (const line of lines) addStates(/^\s*#\+(?:SEQ_|TYP_)?TODO:(.*)/i.exec(line)?.[1] ?? "");
  todo.delete("|");

  const words: string[] = [];
  let inBlock = false;
  // No drawer that opens before this line has an end.
  let noEndBefore = 0;
  for (let at = 0; at < lines.length; at++) {
    let line = lines[at].trim();
    const heading = ORG_HEADING.exec(lines[at]);
    if (heading) {
      inBlock = false;
      line = lines[at].slice(heading[0].length).trim();
      const first = line.split(/\s/, 1)[0];
      if (todo.has(first)) line = line.slice(first.length).trim();
      line = line.replace(/^\[#[A-Za-z0-9]\]/, "");
      const last = line.split(/\s/).pop() ?? "";
      if (/^:(?:[\p{L}\p{N}_@#%]+:)+$/u.test(last)) line = line.slice(0, -last.length);
    } else if (/^#\+(begin|end)_/i.test(line)) {
      inBlock = /^#\+b/i.test(line);
      continue;
    } else if (!inBlock) {
      const drawer = /^:([\w-]+):$/.exec(line)?.[1].toUpperCase();
      if (drawer && drawer !== "END" && at >= noEndBefore) {
        let end = at + 1;
        while (end < lines.length && !ORG_DRAWER_END.test(lines[end]) && !ORG_HEADING.test(lines[end])) end++;
        const closed = end < lines.length && ORG_DRAWER_END.test(lines[end]);
        if (!closed) noEndBefore = end;
        // Without an end it is text to Org, but these two hold no words, as when a preview cuts one.
        if (closed || drawer === "PROPERTIES" || drawer === "LOGBOOK") {
          at = closed ? end : end - 1;
          continue;
        }
      }
      // Properties and drawer marks left alone, keywords, comments, planning and clock lines.
      if (/^(?::[\w@%+-]+:(?:\s|$)|#(?:\+|\s|$)|(?:SCHEDULED|DEADLINE|CLOSED|CLOCK):)/.test(line)) continue;
      line = line.replace(/^:(?:\s|$)/, "").replace(/^(?:[-+*]|\d+[.)])(?:\s+|$)(?:\[[ xX-]\](?:\s+|$))?/, "");
    }
    if (!inBlock) {
      line = line
        .replace(ORG_LINK, (_match, target: string, label?: string) => label || target)
        .replace(/\[(?:\d*\/\d*|\d*%)\]/g, "")
        // Twice, for one mark inside another.
        .replace(ORG_EMPHASIS, "$2")
        .replace(ORG_EMPHASIS, "$2");
    }
    words.push(line);
  }
  return words.join(" ").replace(/\s+/g, " ").trim();
}

const wikiStates = (): string | undefined => {
  const { $tw } = globalThis as { $tw?: { wiki?: { getTiddlerText?: (title: string) => string | undefined } } };
  return $tw?.wiki?.getTiddlerText?.("$:/config/tiddly-org/todo-keywords");
};

/** The words around an Org note's link to `title`, for its backlinks. */
export function orgBacklinkSnippet(text: string, title: string): string {
  const states = wikiStates();
  const compact = orgSnippet(text, states);
  if (!compact) return "No preview available.";
  // `[[file:dir/Title.org::*Heading]]` links to the note `Title`.
  const link = [...text.matchAll(ORG_LINK)].find(
    ([, target]) =>
      target
        .replace(/^file:(?:.*\/)?/, "")
        .replace(/(?:\.org)?(?:::.*)?$/i, "")
        .split("#")[0] === title,
  );
  const at = link ? orgSnippet(text.slice(0, link.index), states).length : Math.max(0, compact.indexOf(title));
  const start = Math.max(0, at - 48);
  const end = Math.min(compact.length, at + title.length + 48);
  return `${start > 0 ? "... " : ""}${compact.slice(start, end).trim()}${end < compact.length ? " ..." : ""}`;
}

const DRAWING_TYPE = "application/vnd.excalidraw+json";
const MARKUP_TYPES = ["", "text/vnd.tiddlywiki", "text/x-markdown", "text/markdown", "text/html"];

/** What a preview of a note shows: its words, or its kind when its text is data. */
export function notePreview(fields: { type?: unknown; text?: unknown }): string {
  const type = String(fields.type ?? "");
  if (type === "application/pdf") return "PDF";
  if (type === DRAWING_TYPE) return "Drawing";
  if (type.startsWith("image/")) return "Image";
  if (type.startsWith("audio/")) return "Audio";
  if (type.startsWith("video/")) return "Video";
  // A preview needs only the start, and notes can be large.
  const text = typeof fields.text === "string" ? fields.text.slice(0, 10_000) : "";
  if (type === "text/x-org") return orgSnippet(text, wikiStates());
  if (!MARKUP_TYPES.includes(type)) return text.replace(/\s+/g, " ").trim();
  const words = toPlainSnippet(text);
  return !words && text.includes("<$tiddly-bullets-outline") ? "Outline" : words;
}
