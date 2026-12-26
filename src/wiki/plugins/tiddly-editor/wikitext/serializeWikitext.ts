import { serializeInline } from "./inline";
import type { WikiDocJSON, WikiNodeJSON } from "./types";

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

function serializeTable(node: WikiNodeJSON): string[] {
  return (node.content ?? []).map((row) => {
    const rowType = (row.attrs?.rowType as string | null) ?? "";
    const cells = (row.content ?? []).map((cell) => {
      const text = inlineText(cell.content ?? []);
      return cell.type === "tableHeader" ? `!${text}` : text;
    });
    return `|${cells.join("|")}|${rowType}`;
  });
}

function nodeText(node: WikiNodeJSON): string {
  return (node.content ?? []).map((child) => child.text ?? "").join("");
}

function blocksToLines(nodes: WikiNodeJSON[]): string[] {
  const lines: string[] = [];
  for (const [i, node] of nodes.entries()) {
    // A blank line ends the list above. Drop it between a task list and bullets that had none.
    if (node.attrs?.joined && STAR_LISTS.has(node.type) && STAR_LISTS.has(nodes[i - 1]?.type)) lines.pop();
    switch (node.type) {
      case "paragraph":
        lines.push(serializeInline(node.content), "");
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

export function serializeDocToWikitext(doc: WikiDocJSON | { content?: WikiNodeJSON[] }): string {
  const lines = trimTrailingBlank(blocksToLines(doc.content ?? []));
  return lines.join("\n");
}
