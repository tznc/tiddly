import { cellNodes, cellTag, cellTree } from "../cell-blocks";
import { isAddress, outsideTokens, parseInline, splitAtTokens } from "./inline";
import { serializeDocToWikitext } from "./serializeWikitext";
import { paragraph, textNode, type WikiDocJSON, type WikiNodeJSON } from "./types";

const PRAGMA_START_RE = /^\\(rules|import|define|function|procedure|widget)(\s|$)/;
const LIST_ITEM_RE = /^([*#;:>]+)\s?(.*)$/;
const TASK_RE = /^\[([ x])\](?:\s(.*))?$/;
const HEADING_RE = /^(!{1,6})\s?(.*)$/;
const HR_RE = /^-{3,}$/;
const TABLE_ROW_RE = /^\|.*\|([fhck]?)$/;
const INDENT_RE = /^@@margin-left:(2|4|6|8|10|12)rem;$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractLeadingPragma(lines: string[]): { source: string | null; rest: string[] } {
  let i = 0;
  let inBody = false;
  while (i < lines.length) {
    const line = lines[i];
    if (inBody) {
      i++;
      if (/^\\end(\s|$)/.test(line.trim())) {
        inBody = false;
      }
      continue;
    }
    if (PRAGMA_START_RE.test(line)) {
      // `\define name(params)` alone on its line means a multiline body follows,
      // terminated by `\end`; trailing text after the closing paren is a single-line body.
      const definesBody = /^\\(define|function|procedure|widget)\s+\S+\([^)]*\)\s*$/.test(line);
      i++;
      if (definesBody) inBody = true;
      continue;
    }
    if (line.trim() === "" && i > 0) {
      i++;
      continue;
    }
    break;
  }
  if (i === 0) return { source: null, rest: lines };
  const source = lines.slice(0, i).join("\n").replace(/\n+$/, "");
  return { source, rest: lines.slice(i) };
}

function findTagBlockEnd(lines: string[], startIdx: number, tagName: string): number {
  const openLine = lines[startIdx];
  const openTrimmed = openLine.trim();
  if (/\/>\s*$/.test(openTrimmed) || new RegExp(`</${escapeRegExp(tagName)}>\\s*$`).test(openTrimmed)) {
    return startIdx;
  }
  const openRe = new RegExp(`<${escapeRegExp(tagName)}(?=[\\s>/])`, "g");
  const closeRe = new RegExp(`</${escapeRegExp(tagName)}>`, "g");
  let depth = 1;
  for (let k = startIdx + 1; k < lines.length; k++) {
    const opens = (lines[k].match(openRe) || []).length;
    const closes = (lines[k].match(closeRe) || []).length;
    depth += opens - closes;
    if (depth <= 0) return k;
  }
  return lines.length - 1;
}

function sliceTagAttrs(line: string, tagName: string): { attrsSource: string; innerSameLine: string | null } {
  const openMarker = `<${tagName}`;
  const start = line.indexOf(openMarker) + openMarker.length;
  let quote: string | null = null;
  let i = start;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ">") break;
  }
  const attrsSource = line.slice(start, i).replace(/\/$/, "").trim();
  const closeTag = `</${tagName}>`;
  const closeIdx = line.indexOf(closeTag, i + 1);
  const innerSameLine = closeIdx !== -1 && i + 1 < line.length ? line.slice(i + 1, closeIdx) : null;
  return { attrsSource, innerSameLine };
}

function parseHtmlOrWidgetBlock(lines: string[], startIdx: number): { node: WikiNodeJSON; nextIdx: number } {
  const line = lines[startIdx];
  const match = line.trim().match(/^<(\$?[A-Za-z][\w.-]*)/);
  const rawTag = match![1];
  const isWidget = rawTag.startsWith("$");
  const tagName = isWidget ? rawTag.slice(1) : rawTag;
  const endIdx = findTagBlockEnd(lines, startIdx, rawTag);

  if (!isWidget) {
    const source = lines.slice(startIdx, endIdx + 1).join("\n");
    return { node: { type: "htmlBlock", attrs: { source } }, nextIdx: endIdx };
  }

  // Outline-mode blocks get their own node type (not the generic widgetBlock) so the editor
  // always renders the live, interactive bullet tree instead of a raw tag/attrs editing form.
  if (tagName === "tiddly-bullets-outline") {
    return { node: { type: "outlineBlock" }, nextIdx: endIdx };
  }

  const { attrsSource, innerSameLine } = sliceTagAttrs(line, rawTag);
  let content: WikiNodeJSON[];
  if (endIdx === startIdx) {
    content = innerSameLine ? parseBlocks(innerSameLine.split(/\r?\n/)) : [];
  } else {
    content = parseBlocks(lines.slice(startIdx + 1, endIdx));
  }
  return {
    node: { type: "widgetBlock", attrs: { tag: tagName, attrsSource }, content },
    nextIdx: endIdx,
  };
}

function parseQuoteblock(lines: string[], startIdx: number): { node: WikiNodeJSON; nextIdx: number } {
  let endIdx = lines.length - 1;
  for (let k = startIdx + 1; k < lines.length; k++) {
    if (/^<<<+/.test(lines[k].trim())) {
      endIdx = k;
      break;
    }
  }
  const inner = lines.slice(startIdx + 1, endIdx);
  const content = parseBlocks(inner);
  return { node: { type: "quoteblock", content }, nextIdx: endIdx };
}

function parseCodeBlock(lines: string[], startIdx: number): { node: WikiNodeJSON; nextIdx: number } {
  const language = lines[startIdx].trim().slice(3).trim();
  let endIdx = lines.length - 1;
  for (let k = startIdx + 1; k < lines.length; k++) {
    if (lines[k].trim() === "```") {
      endIdx = k;
      break;
    }
  }
  const code = lines.slice(startIdx + 1, endIdx).join("\n");
  const node: WikiNodeJSON = { type: "codeBlock", attrs: { language: language || null } };
  if (code.length > 0) node.content = [{ type: "text", text: code }];
  return { node, nextIdx: endIdx };
}

// What the save writes for a link or an image tooltip with a `|`, which `[[ ]]` and `[img[ ]]` cannot hold.
const BARRED_RE =
  /<a href="""([^"]*)""">([^<]*)<\/a>|<\$link to="""([^"]*)""">([^<]*)<\/\$link>|\[img tooltip="""([^"]*)""" \[([^\]]+)\]\]/g;

function readBarred(node: WikiNodeJSON): WikiNodeJSON[] {
  const text = node.text;
  if (text === undefined || node.marks?.some((mark) => mark.type === "code")) return [node];
  const nodes: WikiNodeJSON[] = [];
  let last = 0;
  const plain = (end: number) => end > last && nodes.push({ ...node, text: text.slice(last, end) });
  for (const match of text.matchAll(BARRED_RE)) {
    const [all, href = match[3], label = match[4], , , tooltip, src] = match;
    if (!(tooltip ?? label).includes(tooltip ? "|" : "&#124;")) continue;
    plain(match.index);
    last = match.index + all.length;
    const link = { type: "link", attrs: { href } };
    nodes.push(
      tooltip
        ? { type: "image", attrs: { src, alt: tooltip }, ...(node.marks && { marks: node.marks }) }
        : textNode(label.replaceAll("&#124;", "|"), [...(node.marks ?? []), link]),
    );
  }
  if (!last) return [node];
  plain(text.length);
  return nodes;
}

/** The lines of text of a table cell, or of an item in it, as paragraphs: a `<br>` in no mark ends one. */
function cellLines(text: string): WikiNodeJSON[] {
  const lines: WikiNodeJSON[][] = [[]];
  for (const node of parseInline(text).flatMap(readBarred)) {
    if (node.type === "hardBreak" && !node.marks?.length) lines.push([]);
    else if (node.text === undefined || node.marks?.some((mark) => mark.type === "code" || mark.type === "link"))
      lines.at(-1)!.push(node);
    else lines.at(-1)!.push({ ...node, text: outsideTokens(node.text, (part) => part.replaceAll("&#124;", "|")) });
  }
  return lines.map((line) => lineBlock(line) ?? paragraph(line));
}

/** A line that is only a macro call, or a transclusion with a field or template, is its block, as outside a table. */
function lineBlock(line: WikiNodeJSON[]): WikiNodeJSON | null {
  const [only, ...rest] = line;
  if (rest.length || only?.marks?.length || !only?.text) return null;
  const source = only.text.trim();
  // A plain `{{Title}}` stays text: the cell shows it with the note's name.
  return macroCallCandidate(source) ?? (/\|\||!!|##/.test(source) ? transcludeCandidate(source) : null);
}

/** A table cell, with the entities that the save writes for `|`, `!`, `~`, `>` and `<` read back. */
function parseCell(source: string, isHeader: boolean, column: number): WikiNodeJSON[] {
  // The save puts an empty comment between a web address and the entity for a `|`.
  let text = source.replaceAll("<!---->&#124;", "&#124;");
  if (!isHeader) {
    text = text.replace(/^&#33;/, "!");
    const alone = /^&#(126|62|60);$/.exec(text);
    // A `<` in the first column merges with nothing, so it needs no entity.
    if (alone && (column > 0 || alone[1] !== "60")) text = String.fromCharCode(Number(alone[1]));
  }
  const tree = cellTree(
    splitAtTokens(text, (token) => cellTag(token) !== null),
    cellTag,
  );
  return tree?.length ? cellNodes(tree, cellLines) : cellLines(text);
}

function parseTable(lines: string[], startIdx: number): { node: WikiNodeJSON; nextIdx: number } {
  let endIdx = startIdx;
  while (endIdx + 1 < lines.length && TABLE_ROW_RE.test(lines[endIdx + 1].trim())) endIdx++;
  const rows: WikiNodeJSON[] = [];
  for (let k = startIdx; k <= endIdx; k++) {
    const trimmed = lines[k].trim();
    const rowMatch = trimmed.match(TABLE_ROW_RE)!;
    const rowType = rowMatch[1] || null;
    const inner = trimmed.slice(1, rowType ? -2 : -1);
    const bars = outsideTokens(inner, (part) => part.replaceAll("|", "\0"));
    const cells = bars.split("\0").map((cell, column) => {
      const isHeader = cell.startsWith("!");
      const cellText = isHeader ? cell.slice(1) : cell;
      return {
        type: isHeader ? "tableHeader" : "tableCell",
        content: parseCell(cellText, isHeader, column),
      };
    });
    rows.push({ type: "tableRow", attrs: { rowType }, content: cells });
  }
  return { node: { type: "table", content: rows }, nextIdx: endIdx };
}

type ListLine = { markers: string; text: string };

function containerTypeFor(char: string): string {
  switch (char) {
    case "*":
      return "bulletList";
    case "#":
      return "orderedList";
    case ";":
    case ":":
      return "definitionList";
    case ">":
      return "blockquote";
    default:
      return "bulletList";
  }
}

function itemTypeFor(char: string): string | null {
  switch (char) {
    case "*":
    case "#":
      return "listItem";
    case ";":
      return "definitionTerm";
    case ":":
      return "definitionItem";
    default:
      return null;
  }
}

function buildSiblingsAtDepth(items: ListLine[], depth: number): WikiNodeJSON[] {
  const result: WikiNodeJSON[] = [];
  let idx = 0;
  let joined = false;
  while (idx < items.length) {
    // Group by container type, not raw marker char: ';' (term) and ':' (item) both
    // belong to the same definitionList and must land in one container.
    const containerType = containerTypeFor(items[idx].markers[depth]);
    // `* [ ] text` is how a task is saved. Tasks and plain bullets next to each other make separate lists.
    let isTask: boolean | undefined;
    let split = false;
    let j = idx;
    for (; j < items.length && containerTypeFor(items[j].markers[depth]) === containerType; j++) {
      // A deeper line belongs to the item above it.
      if (containerType !== "bulletList" || items[j].markers.length > depth + 1) continue;
      const task = TASK_RE.test(items[j].text);
      split = isTask !== undefined && task !== isTask;
      if (split) break;
      isTask = task;
    }
    const type = containerType === "bulletList" && isTask !== false ? "taskList" : containerType;
    const list = buildGroup(items.slice(idx, j), depth, containerType, type);
    // No blank line was between them, so the save adds none.
    if (joined) list.attrs = { joined };
    result.push(list);
    joined = split;
    idx = j;
  }
  return result;
}

function buildGroup(items: ListLine[], depth: number, containerType: string, type: string): WikiNodeJSON {
  const isTaskList = type === "taskList";
  const container: WikiNodeJSON = { type, content: [] };
  const isDefinitionList = containerType === "definitionList";
  let idx = 0;
  while (idx < items.length) {
    const item = items[idx];
    const char = item.markers[depth];
    idx++;

    // Definition terms/items hold inline content directly (dt/dd have no block
    // wrapper); they also don't nest further sub-lists in practice.
    if (isDefinitionList) {
      container.content!.push({ type: itemTypeFor(char)!, content: parseInline(item.text) });
      continue;
    }

    const task = isTaskList ? item.text.match(TASK_RE) : null;
    const leafChildren: WikiNodeJSON[] = [paragraph(parseInline(task ? (task[2] ?? "") : item.text))];
    const nestedRun: ListLine[] = [];
    while (
      idx < items.length &&
      items[idx].markers.length > depth + 1 &&
      containerTypeFor(items[idx].markers[depth]) === containerType
    ) {
      nestedRun.push(items[idx]);
      idx++;
    }
    if (nestedRun.length > 0) leafChildren.push(...buildSiblingsAtDepth(nestedRun, depth + 1));

    const itemType = itemTypeFor(char);
    if (isTaskList) {
      const checked = task !== null && task[1] !== " ";
      container.content!.push({ type: "taskItem", attrs: { checked }, content: leafChildren });
    } else if (itemType) {
      container.content!.push({ type: itemType, content: leafChildren });
    } else {
      container.content!.push(...leafChildren);
    }
  }
  return container;
}

/** Consecutive list lines. A change of marker starts another list, and a blank line ends them all, as in TiddlyWiki. */
function parseListBlock(lines: string[], startIdx: number): { nodes: WikiNodeJSON[]; nextIdx: number } {
  const items: ListLine[] = [];
  let j = startIdx;
  while (j < lines.length) {
    const m = lines[j].trim().match(LIST_ITEM_RE);
    if (!m) break;
    items.push({ markers: m[1], text: m[2].trim() });
    j++;
  }
  return { nodes: buildSiblingsAtDepth(items, 0), nextIdx: j - 1 };
}

export function macroCallCandidate(trimmed: string): WikiNodeJSON | null {
  if (!trimmed.startsWith("<<") || trimmed.startsWith("<<<") || !trimmed.endsWith(">>")) return null;
  const inner = trimmed.slice(2, -2).trim();
  if (!inner || inner.includes(">>")) return null;
  const spaceIdx = inner.indexOf(" ");
  const name = spaceIdx === -1 ? inner : inner.slice(0, spaceIdx);
  const argsSource = spaceIdx === -1 ? "" : inner.slice(spaceIdx + 1).trim();
  return { type: "macroCallBlock", attrs: { name, argsSource } };
}

function transcludeCandidate(trimmed: string): WikiNodeJSON | null {
  if (!trimmed.startsWith("{{") || !trimmed.endsWith("}}")) return null;
  const inner = trimmed.slice(2, -2);
  // Braces inside: a {{{ filter }}}, or several transclusions on one line. {{c1::...}} is a cloze deletion.
  if (!inner || /[{}]/.test(inner) || /^c\d+::/.test(inner)) return null;
  const parts = inner.split("||");
  return { type: "transcludeBlock", attrs: { title: parts[0] ?? "", template: parts[1] ?? null } };
}

/** Between `"""`, `@@` or `$$$`, a line break is more than a space, so such a paragraph stays as typed. */
const NEEDS_LINES_RE = /"""[^]*\n|\n(?:@@|\$\$\$)$/m;

/**
 * Every character of a block with its marks, to see whether a save gives the block back. It leaves out what a save
 * may change: spacing, `<$w></$w>`, the length of a divider, how marks are nested, and `[[ ]]` around an address.
 */
function reading(source: string): string {
  const text = source.replace(/>\s*<\/\$[\w.-]+>/g, "/>").replace(/^-{3,}$/, "---");
  return parseInline(text)
    .flatMap((node) => {
      const marks = (node.marks ?? [])
        .filter((mark) => mark.attrs?.href !== node.text || !isAddress(node.text ?? ""))
        .map((mark) => mark.type + String(mark.attrs?.href ?? ""));
      const shown =
        node.text === undefined ? [node.type + JSON.stringify(node.attrs)] : [...node.text.replace(/\s+/g, "")];
      return shown.map((part) => part + marks.sort().join());
    })
    .join("\n");
}

/** The blocks of an indent wrapper, only in the lines that the editor writes. Anything else stays as typed. */
function parseIndented(lines: string[], startIdx: number) {
  const level = Number(INDENT_RE.exec(lines[startIdx])?.[1] ?? 0) / 2;
  if (!level) return null;
  // Not `indexOf("@@")`: many openers with one far end would parse the same lines again and again.
  let endIdx = startIdx + 1;
  while (endIdx < lines.length && !lines[endIdx].startsWith("@@")) endIdx++;
  if (lines[endIdx] !== "@@") return null;
  const inner = lines.slice(startIdx + 1, endIdx).map((line) => line.replace(/^<!---->(?=@@)/, ""));
  const nodes = parseBlocks(inner).map((node) => ({ ...node, attrs: { ...node.attrs, indent: level } }));
  const same = serializeDocToWikitext({ content: nodes }) === lines.slice(startIdx, endIdx + 1).join("\n");
  return same ? { nodes, level, endIdx } : null;
}

export function parseBlocks(lines: string[], topLevel = false): WikiNodeJSON[] {
  const nodes: WikiNodeJSON[] = [];
  let i = 0;
  let start = 0;
  let checked = 0;
  let wrapper = { level: 0, endIdx: 0 };
  // The editor saves only what its nodes hold. A block that would not come back whole stays a block of its source.
  const keepWhole = () => {
    const added = nodes.slice(checked);
    const source = lines.slice(start, i).join("\n").trim();
    const cutsLines = added[0]?.type === "paragraph" && NEEDS_LINES_RE.test(source);
    if (added.length > 0 && (cutsLines || reading(serializeDocToWikitext({ content: added })) !== reading(source))) {
      nodes.splice(checked, added.length, { type: "htmlBlock", attrs: { source } });
    }
    checked = nodes.length;
    start = i;
  };
  while (i < lines.length) {
    keepWhole();
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === "") {
      i++;
      continue;
    }

    const indented = topLevel ? parseIndented(lines, i) : null;
    // The editor writes neighbours of one level in one wrapper.
    const twin = indented?.level === wrapper.level && lines.slice(wrapper.endIdx + 1, i).every((l) => l === "");
    if (indented && !twin) {
      nodes.push(...indented.nodes);
      wrapper = indented;
      i = indented.endIdx + 1;
      // Its blocks were checked one by one.
      checked = nodes.length;
      start = i;
      continue;
    }

    if (/^<<<+/.test(trimmed)) {
      const { node, nextIdx } = parseQuoteblock(lines, i);
      nodes.push(node);
      i = nextIdx + 1;
      continue;
    }

    if (/^<(\$?[A-Za-z][\w.-]*)/.test(trimmed)) {
      const { node, nextIdx } = parseHtmlOrWidgetBlock(lines, i);
      nodes.push(node);
      i = nextIdx + 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const { node, nextIdx } = parseCodeBlock(lines, i);
      nodes.push(node);
      i = nextIdx + 1;
      continue;
    }

    if (TABLE_ROW_RE.test(trimmed)) {
      const { node, nextIdx } = parseTable(lines, i);
      nodes.push(node);
      i = nextIdx + 1;
      continue;
    }

    if (HR_RE.test(trimmed)) {
      nodes.push({ type: "horizontalRule" });
      i++;
      continue;
    }

    const headingMatch = trimmed.match(HEADING_RE);
    if (headingMatch) {
      nodes.push({ type: "heading", attrs: { level: headingMatch[1].length }, content: parseInline(headingMatch[2]) });
      i++;
      continue;
    }

    if (LIST_ITEM_RE.test(trimmed)) {
      const list = parseListBlock(lines, i);
      nodes.push(...list.nodes);
      i = list.nextIdx + 1;
      continue;
    }

    // An empty Macro Call block, on a line of its own. It is not a block start: in a paragraph it stays text.
    const emptyMacro = lines[i] === "<<>>" && !lines[i + 1]?.trim();
    const macroCall = emptyMacro
      ? { type: "macroCallBlock", attrs: { name: "", argsSource: "" } }
      : macroCallCandidate(trimmed);
    if (macroCall) {
      nodes.push(macroCall);
      i++;
      continue;
    }

    const transclude = transcludeCandidate(trimmed);
    if (transclude) {
      nodes.push(transclude);
      i++;
      continue;
    }

    // Plain paragraph: consume consecutive non-blank, non-block-start lines as one block.
    const paragraphLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines[i])) {
      paragraphLines.push(lines[i]);
      i++;
    }
    nodes.push(paragraph(parseLines(paragraphLines)));
  }
  keepWhole();
  return nodes;
}

/** The nodes of a paragraph, with each line break in its text as a `softBreak` node. */
function parseLines(lines: string[]): WikiNodeJSON[] {
  const source = lines.join("\n").trim();
  const nodes = parseInline(source);
  // Code holds only text, so a break inside it cannot be kept. A comment or formula over several lines is
  // nothing the editor knows. Such a paragraph is joined to one line, which keeps its note out of the editor.
  const isCode = (node: WikiNodeJSON) => node.marks?.some((mark) => mark.type === "code");
  const hidden = source.match(/<!--[^]*?-->|\$\$[^]*?\$\$/g)?.some((found) => found.includes("\n"));
  if (hidden || nodes.some((node) => isCode(node) && node.text?.includes("\n")))
    return parseInline(lines.join(" ").trim());
  return nodes.flatMap((node) => {
    if (node.text === undefined) return [node];
    const softBreak = { type: "softBreak", ...(node.marks && { marks: node.marks }) };
    return node.text
      .split("\n")
      .flatMap((text, i) => [...(i ? [softBreak] : []), ...(text ? [{ ...node, text }] : [])]);
  });
}

export function isBlockStart(line: string): boolean {
  const trimmed = line.trim();
  return (
    /^<<<+/.test(trimmed) ||
    /^<(\$?[A-Za-z][\w.-]*)/.test(trimmed) ||
    trimmed.startsWith("```") ||
    TABLE_ROW_RE.test(trimmed) ||
    HR_RE.test(trimmed) ||
    HEADING_RE.test(trimmed) ||
    LIST_ITEM_RE.test(trimmed) ||
    macroCallCandidate(trimmed) !== null ||
    transcludeCandidate(trimmed) !== null
  );
}

/** Without `indents`, an indent wrapper stays as typed. */
export function parseWikitextToDoc(text: string, indents = true): WikiDocJSON {
  const lines = (text ?? "").split(/\r?\n/);
  const { source: pragmaSource, rest } = extractLeadingPragma(lines);
  const content: WikiNodeJSON[] = [];
  if (pragmaSource) content.push({ type: "pragmaBlock", attrs: { source: pragmaSource } });
  content.push(...parseBlocks(rest, indents));
  return { type: "doc", content: content.length > 0 ? content : [paragraph()] };
}
