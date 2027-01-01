/** The name of an `.org` heading for a task row or card: formatted by the note's own parser. */
import { Fragment, type ReactNode, useMemo } from "react";

import type { OrgItem } from "../../../lib/types";
import { Badge } from "../components/ui/badge";
import { orgSnippet } from "../lib/snippet";
import { TODO_KEYWORDS_CONFIG } from "./todo-actions";

type TwNode = {
  tag?: string;
  text?: string;
  attributes?: { class?: { value: string } };
  children?: TwNode[];
};

declare const $tw: {
  wiki: {
    getTiddlerText(title: string): string | undefined;
    parseText(type: string, text: string): { tree: TwNode[] };
  };
};

const STYLES = ["strong", "em", "u", "s", "code"] as const;
// No character that starts Org markup: the name reads as it is.
const PLAIN = /^[^*/_=~+[{<\\]*$/;
const COOKIE = /\[(\d+%|\d+\/\d+)\]/g;
// Lines of the file that change how its headings read.
const SETTINGS = /^[ \t]*#\+(?:(?:SEQ_|TYP_)?TODO|MACRO|AUTHOR):.*$/gim;

const hasClass = (node: TwNode | undefined, name: string) => !!node?.attributes?.class?.value.split(" ").includes(name);

const findHeading = (nodes: TwNode[]): TwNode | undefined => {
  for (const node of nodes) {
    const found = hasClass(node, "tiddly-org-headline") ? node : findHeading(node.children ?? []);
    if (found) return found;
  }
};

/** Styles stay. A link gives only its words, because the row is already a button. */
const draw = (nodes: TwNode[] = []): ReactNode =>
  nodes.map((node, index) => {
    const Style = STYLES.find((tag) => tag === node.tag) ?? Fragment;
    return <Style key={index}>{node.text ?? draw(node.children)}</Style>;
  });

type Name = { name: ReactNode; progress: string[] };

const parse = (source: string): Name | undefined => {
  const children = findHeading($tw.wiki.parseText("text/x-org", source).tree)?.children;
  if (!children) return;
  const progress: string[] = [];
  const isChip = (node: TwNode | undefined) => hasClass(node, "tiddly-org-chip");
  const words = children
    // The row shows the state and priority itself. A space follows each.
    .filter((node, index) => !isChip(node) && !isChip(children[index - 1]) && !hasClass(node, "tiddly-org-tags"))
    .map((node) => ({
      ...node,
      text: node.text?.replace(COOKIE, (_, count: string) => {
        progress.push(count);
        return "";
      }),
    }));
  return { name: draw(words), progress };
};

// Prose, on a line of its own or after a list box. Reading its markup takes most of the time, and no count needs it.
// Lines that can be more than prose stay: dates, drawers, blocks, tables and other list items.
const PROSE = /^([ \t]*(?:(?:[-+]|\d+[.)])[ \t]+(?:\[@\d+\][ \t]+)?\[[ xX-]\][ \t]+)?)(?!\p{L}[.)]|[A-Z]+:)\p{L}.*$/gmu;

type File = { text: string; bytes: Uint8Array; settings: string[]; names: Map<string, Name | undefined> };
// A board asks for every heading of a file, and again after each edit.
const files = new Map<string, File>();
const fileOf = (title: string, text: string): File => {
  const last = files.get(title);
  if (last?.text === text) return last;
  const names: File["names"] = last && last.names.size < 5000 ? last.names : new Map();
  const file = { text, bytes: new TextEncoder().encode(text), settings: text.match(SETTINGS) ?? [], names };
  files.set(title, file);
  return file;
};

const read = (text: string, { file: title, path, start, end, level }: OrgItem): Name => {
  const listed = path[path.length - 1];
  const asListed = { name: listed, progress: [] };
  if (PLAIN.test(listed)) return asListed;
  const { bytes, settings, names } = fileOf(title, text);
  // The list has UTF-8 offsets, and its `end` is the next heading of any level.
  const decode = (to?: number) => new TextDecoder().decode(bytes.subarray(start, to));
  const line = decode(end).split("\n", 1)[0];
  if (!line.includes(listed)) return asListed;
  // Only a count needs the lines below, subheadings too.
  const section = /[%/]\d*\]/.test(listed)
    ? decode()
        .split(new RegExp(`\\n(?=\\*{1,${level}}[ \\t])`), 1)[0]
        .replace(PROSE, "$1x")
    : line;
  const source = [...settings, section].join("\n");
  const key = `${$tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG)}\n${source}`;
  if (!names.has(key)) names.set(key, parse(source));
  return names.get(key) ?? asListed;
};

/** The formatted name, and the counts of its `[1/3]` and `[50%]` cookies. */
export const useHeadingName = (heading: OrgItem | undefined) => {
  const text = heading && $tw.wiki.getTiddlerText(heading.file);
  return useMemo(
    () => (heading ? read(text ?? "", heading) : { name: undefined, progress: [] as string[] }),
    [heading, text],
  );
};

/** The counts of a heading, one pill each. */
export const ProgressPills = ({ progress }: { progress: string[] }) =>
  progress.map((count, index) => (
    <Badge className="tabular-nums" key={index} title="Subtasks done">
      {count}
    </Badge>
  ));

/** The tooltip of a task: its note, then the headings that lead to it. */
export const taskTitle = (title: string, heading: OrgItem | undefined): string =>
  heading ? `${title}: ${heading.path.map((part) => orgSnippet(part)).join(" / ")}` : title;
