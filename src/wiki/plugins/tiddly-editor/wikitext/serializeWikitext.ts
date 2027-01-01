import { cellSource as cellBlocks } from "../cell-blocks";
import { isAddress, outsideTokens, serializeInline, stopAddresses } from "./inline";
import { isBlockStart, parseBlocks } from "./parseWikitext";
import { meaning, type ParseNode } from "./roundTrip";
import { INDENT_TYPES, indentOf, textNode, type WikiDocJSON, type WikiNodeJSON } from "./types";

function trimTrailingBlank(lines: string[]): string[] {
  const out = [...lines];
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out;
}

const LISTS = new Set(["bulletList", "orderedList", "taskList", "definitionList", "blockquote"]);
const STAR_LISTS = new Set(["bulletList", "taskList"]);

/**
 * TiddlyWiki list items, `>` quotes and table cells hold one line of inline text. Any other block in
 * them is reduced to its lines of text: the note keeps every word, and loses only the block's look.
 */
function inlineLines(node: WikiNodeJSON): string[] {
  if (node.type === "codeBlock") {
    const code = nodeText(node).split("\n");
    return code.filter((line) => line.trim() !== "").map((line) => `\`${line}\``);
  }
  if (node.type === "paragraph" || node.type === "heading") return [serializeInline(node.content)];
  if (node.content) return node.content.flatMap(inlineLines);
  return [trimTrailingBlank(blocksToLines([node])).join(" ")];
}

const inlineText = (nodes: WikiNodeJSON[]): string => nodes.flatMap(inlineLines).join("<br>");

function serializeListItems(items: WikiNodeJSON[], prefix: string): string[] {
  const lines: string[] = [];
  for (const item of items) {
    const children = item.content ?? [];
    const task = item.type === "taskItem" ? (item.attrs?.checked ? "[x] " : "[ ] ") : "";
    lines.push(`${prefix} ${task}${inlineText(children.filter((c) => !LISTS.has(c.type)))}`.trimEnd());
    for (const list of children.filter((c) => LISTS.has(c.type))) {
      lines.push(...serializeContainerAtPrefix(list, prefix));
    }
  }
  return lines;
}

function serializeDefinitionItems(items: WikiNodeJSON[], prefix: string): string[] {
  return items.map((item) => {
    const char = item.type === "definitionTerm" ? ";" : ":";
    return `${prefix}${char} ${serializeInline(item.content)}`.trimEnd();
  });
}

function serializeBlockquoteList(content: WikiNodeJSON[], prefix: string): string[] {
  const lines: string[] = [];
  for (const node of content) {
    if (LISTS.has(node.type)) lines.push(...serializeContainerAtPrefix(node, prefix));
    else lines.push(...inlineLines(node).map((line) => `${prefix} ${line}`.trimEnd()));
  }
  return lines;
}

function serializeContainerAtPrefix(node: WikiNodeJSON, parentPrefix: string): string[] {
  switch (node.type) {
    case "bulletList":
    case "taskList":
      return serializeListItems(node.content ?? [], `${parentPrefix}*`);
    case "orderedList":
      return serializeListItems(node.content ?? [], `${parentPrefix}#`);
    case "definitionList":
      return serializeDefinitionItems(node.content ?? [], parentPrefix);
    case "blockquote":
      return serializeBlockquoteList(node.content ?? [], `${parentPrefix}>`);
    default:
      return [];
  }
}

/** A link label or an image tooltip with a `|` needs another syntax: `[[ ]]` and `[img[ ]]` end it there. */
function withoutBars(node: WikiNodeJSON): WikiNodeJSON {
  if (node.content) return { ...node, content: node.content.map(withoutBars) };
  const alt = String(node.attrs?.alt ?? "");
  if (node.type === "image" && alt.includes("|")) {
    return textNode(`[img tooltip="""${alt}""" [${String(node.attrs?.src ?? "")}]]`, node.marks);
  }
  const link = node.marks?.find((mark) => mark.type === "link");
  if (!link || !node.text?.includes("|")) return node;
  const href = String(link.attrs?.href ?? "");
  const [open, close] = isAddress(href) ? [`<a href="""${href}""">`, "</a>"] : [`<$link to="""${href}""">`, "</$link>"];
  const marks = node.marks!.filter((mark) => mark !== link);
  return textNode(open + node.text.replaceAll("|", "&#124;") + close, marks);
}

/** One cell of a row, with an entity for what TiddlyWiki would read as the table's own syntax. */
function cellSource(cell: WikiNodeJSON, column: number): string {
  const lines = cellBlocks((cell.content ?? []).map(withoutBars), (node) => inlineText([node]));
  // The empty comment ends a web address before the entity.
  const text = outsideTokens(lines, (part) => stopAddresses(part).replaceAll("|", "&#124;"));
  if (cell.type === "tableHeader") return `!${text}`;
  // Alone in a cell, `~`, `>` and `<` merge it with another.
  if (text === "~" || text === ">" || (text === "<" && column > 0)) return `&#${text.charCodeAt(0)};`;
  return text.replace(/^!/, "&#33;");
}

function serializeTable(node: WikiNodeJSON): string[] {
  return (node.content ?? []).map((row) => {
    const rowType = (row.attrs?.rowType as string | null) ?? "";
    const cells = (row.content ?? []).map(cellSource);
    return `|${cells.join("|")}|${rowType}`;
  });
}

function nodeText(node: WikiNodeJSON): string {
  return (node.content ?? []).map((child) => child.text ?? "").join("");
}

/** The lines of a paragraph. A line that would be read as another block stays on the line above. */
function paragraphText(node: WikiNodeJSON): string {
  const text = serializeInline(node.content, "\n");
  if (!text.includes("\n")) return text;
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  return lines.reduce((all, line, i) => (i ? `${all}${isBlockStart(line) ? " " : "\n"}${line}` : line), "");
}

function blocksToLines(nodes: WikiNodeJSON[]): string[] {
  const lines: string[] = [];
  for (const [i, node] of nodes.entries()) {
    // A blank line ends the list above. Drop it between a task list and bullets that had none.
    if (node.attrs?.joined && STAR_LISTS.has(node.type) && STAR_LISTS.has(nodes[i - 1]?.type)) lines.pop();
    switch (node.type) {
      case "paragraph":
        lines.push(paragraphText(node), "");
        break;
      case "heading":
        lines.push(`${"!".repeat(Number(node.attrs?.level) || 1)} ${serializeInline(node.content)}`, "");
        break;
      case "horizontalRule":
        lines.push("---", "");
        break;
      case "codeBlock": {
        const language = (node.attrs?.language as string | null) ?? "";
        lines.push(`\`\`\`${language}`, ...nodeText(node).split("\n"), "```", "");
        break;
      }
      case "table":
        lines.push(...serializeTable(node), "");
        break;
      case "pragmaBlock":
      case "htmlBlock":
        lines.push(String(node.attrs?.source ?? ""), "");
        break;
      case "widgetBlock": {
        const tag = String(node.attrs?.tag ?? "");
        const attrsSource = String(node.attrs?.attrsSource ?? "");
        const open = attrsSource ? `<$${tag} ${attrsSource}>` : `<$${tag}>`;
        lines.push(open, ...trimTrailingBlank(blocksToLines(node.content ?? [])), `</$${tag}>`, "");
        break;
      }
      case "macroCallBlock": {
        const name = String(node.attrs?.name ?? "");
        const argsSource = String(node.attrs?.argsSource ?? "");
        lines.push(argsSource ? `<<${name} ${argsSource}>>` : `<<${name}>>`, "");
        break;
      }
      case "transcludeBlock": {
        const title = String(node.attrs?.title ?? "");
        const template = node.attrs?.template as string | null;
        lines.push(template ? `{{${title}||${template}}}` : `{{${title}}}`, "");
        break;
      }
      case "outlineBlock":
        lines.push("<$tiddly-bullets-outline/>", "");
        break;
      case "quoteblock":
        lines.push("<<<", ...trimTrailingBlank(blocksToLines(node.content ?? [])), "<<<", "");
        break;
      case "bulletList":
      case "taskList":
        lines.push(...serializeListItems(node.content ?? [], "*"), "");
        break;
      case "orderedList":
        lines.push(...serializeListItems(node.content ?? [], "#"), "");
        break;
      case "definitionList":
        lines.push(...serializeDefinitionItems(node.content ?? [], ""), "");
        break;
      case "blockquote": {
        // A `>` quote holds only text and lists; a `<<<` quote also keeps headings, code and tables.
        const content = node.content ?? [];
        const isPlain = content.every((child) => child.type === "paragraph" || LISTS.has(child.type));
        const holdsQuote = content.some((child) => child.type === "quoteblock");
        if (isPlain || holdsQuote) lines.push(...serializeBlockquoteList(content, ">"), "");
        else lines.push("<<<", ...trimTrailingBlank(blocksToLines(content)), "<<<", "");
        break;
      }
      default:
        break;
    }
  }
  return lines;
}

/** TiddlyWiki's parser: `$tw.wiki.parseText(…).tree`. */
export type Parse = (text: string) => ParseNode[];
declare const $tw: { wiki: { parseText(type: string, text: string): { tree: ParseNode[] } } };
export const parseWiki: Parse = (source) => $tw.wiki.parseText("text/vnd.tiddlywiki", source).tree;

const marginOf = (level: number) => `margin-left:${level * 2}rem;`;

/** A top-level block as saved plain, and as it goes inside an indent wrapper. Level 0 when it cannot go in one. */
function topBlock(node: WikiNodeJSON) {
  // Without the empty line that goes between blocks.
  let lines = blocksToLines([node]).slice(0, -1);
  // An empty line would split a wrapper in two, so an indented note drops paragraphs of only spaces and hard breaks.
  const words = node.content?.filter(({ type }) => type !== "hardBreak"); // In the saved line, typed `<br>` looks like one.
  const empty = node.type === "paragraph" && /^[ \t\r\n]*$/.test(serializeInline(words));
  if (empty) lines = [""];
  const plain = { level: 0, empty, lines, inner: lines };
  const level = INDENT_TYPES.includes(node.type) ? indentOf(node) : 0;
  if (level === 0) return plain;
  // TiddlyWiki ends the wrapper at a line that starts with `@@`, so such a line stays on the one above.
  const oneBlock = () => lines.join("\n").replace(/\n(?=@@)/g, " ");
  let inner = node.type === "paragraph" ? [oneBlock().replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "")] : lines;
  // The editor must open the block again.
  const back = parseBlocks(inner.join("\n").split("\n"));
  if (back.length !== 1 || !INDENT_TYPES.includes(back[0].type)) return plain;
  // The parser drops the space at the end of a line, such as the one typed before the next word.
  const trimmed = (all: string[]) => all.join("\n").replace(/[ \t]+$/gm, "");
  if (trimmed(blocksToLines(back).slice(0, -1)) !== trimmed(inner)) return plain;
  // TiddlyWiki ends the wrapper at a line that starts with `@@`. A comment in front of a highlight stops that.
  if (node.type === "paragraph" && inner[0].startsWith("@@")) inner = [`<!---->${inner[0]}`];
  return /^@@/m.test(inner.join("\n")) ? plain : { level, empty, lines, inner };
}

function wrapperLines(blocks: ReturnType<typeof topBlock>[], levels: number[]): string[] {
  const shown = blocks.map((block, i) => ({ ...block, level: levels[i] })).filter(({ empty }) => !empty);
  return trimTrailingBlank(
    shown.flatMap(({ level, lines, inner }, i) => {
      if (!level) return [...lines, ""];
      const open = level === shown[i - 1]?.level ? [] : [`@@${marginOf(level)}`];
      return [...open, ...inner, ...(level === shown[i + 1]?.level ? [] : ["@@"]), ""];
    }),
  );
}

const PRAGMAS = new Set(["macrodef", "fnprocdef", "import", "parameters"]);

/** Each block TiddlyWiki reads in `tree`, with its style apart. */
function shownBlocks(tree: ParseNode[]) {
  // TiddlyWiki puts all that follows a definition inside it, and the blocks of a `@@` style block inside a void.
  while (tree.length === 1 && PRAGMAS.has(String(tree[0].rule))) tree = tree[0].children ?? [];
  const flat = (node: ParseNode): ParseNode[] => (node.rule === "styleblock" ? node.children!.flatMap(flat) : [node]);
  // Without the comment that a wrapper may put in front of a highlight.
  const uncommented = (_key: string, value: unknown) =>
    Array.isArray(value) ? value.filter((child) => child?.text !== "<!---->") : value;
  return (uncommented("", tree.flatMap(flat)) as ParseNode[]).map((node) => {
    const { style, ...attributes } = (node.attributes ?? {}) as Record<string, { value?: string }>;
    const ordered = (node.orderedAttributes ?? []) as { name: string }[];
    const rest = { ...node, attributes, orderedAttributes: ordered.filter(({ name }) => name !== "style") };
    const body = JSON.stringify(meaning(rest), uncommented);
    return { start: node.start as number, element: node.type === "element", style: style?.value, body };
  });
}

function levelsReadAsMeant(blocks: ReturnType<typeof topBlock>[], parse: Parse): number[] {
  const starts: number[] = [];
  let source = "";
  for (const { lines } of blocks) {
    starts.push(source.length);
    source += `${lines.join("\n")}\n\n`;
  }
  const meant = shownBlocks(parse(source.replace(/\n+$/, ""))); // Ends like the saved text: `<br>` reads by what follows.
  let at = 0;
  const owners = meant.map(({ start }) => {
    while (starts[at + 1] <= start) at++;
    return at;
  });
  // Only an element shows a margin. A block that TiddlyWiki shows nothing for may also open a style block.
  const owned = new Set(owners.filter((_block, i) => meant[i].element));
  const levels = blocks.map(({ level }, i) => (owned.has(i) ? level : 0));
  /** The first block that TiddlyWiki reads otherwise than meant, or -1. */
  const misread = () => {
    const read = shownBlocks(parse(wrapperLines(blocks, levels).join("\n")));
    for (let i = 0; i < Math.max(meant.length, read.length); i++) {
      const block = owners[i] ?? owners[owners.length - 1] ?? 0;
      const style = levels[block] ? marginOf(levels[block]) : meant[i]?.style;
      if (read[i]?.body !== meant[i]?.body || read[i]?.style !== style) return block;
    }
    return -1;
  };
  for (let tries = 0; tries < 6 && levels.some(Boolean); tries++) {
    const bad = misread();
    if (bad < 0) return levels;
    // First the wrapper of that block. Else a sign left open there takes in the wrappers after it.
    if (levels[bad] && tries < 4) levels[bad] = 0;
    else levels.fill(0, levels.slice(bad).some(Boolean) ? bad : 0);
  }
  return levels.map(() => 0);
}

// A key press saves the note and then draws it, so the levels of one note are read once.
let last: { parse?: Parse; key?: string; levels?: number[] } = {};

/** The top-level blocks, and the level each one is saved with. */
function indentation(content: WikiNodeJSON[], parse?: Parse) {
  if (!content.some((node) => indentOf(node) && INDENT_TYPES.includes(node.type))) return { blocks: [], levels: [] };
  const blocks = content.map(topBlock);
  if (!parse) return { blocks, levels: blocks.map(({ level }) => level) };
  try {
    const key = JSON.stringify(blocks);
    if (last.parse !== parse || last.key !== key) last = { parse, key, levels: levelsReadAsMeant(blocks, parse) };
    return { blocks, levels: last.levels! };
  } catch {
    // TiddlyWiki's parser throws on some texts.
    return { blocks, levels: [] };
  }
}

/**
 * The indent each top-level block is saved with. With `parse`, a wrapper is kept only when TiddlyWiki reads the whole
 * note as it reads it without wrappers, plus the margins. It parses the note a few times at most.
 */
export function keptIndents(content: WikiNodeJSON[] = [], parse?: Parse): number[] {
  const { levels } = indentation(content, parse);
  return content.map((_node, i) => levels[i] ?? 0);
}

export function serializeDocToWikitext(doc: WikiDocJSON | { content?: WikiNodeJSON[] }, parse?: Parse): string {
  const content = doc.content ?? [];
  const { blocks, levels } = indentation(content, parse);
  const lines = levels.some(Boolean) ? wrapperLines(blocks, levels) : trimTrailingBlank(blocksToLines(content));
  return lines.join("\n");
}
