/** The name of an `.org` heading for a task row: formatted by the note's own parser. */
import { Fragment, type ReactNode, useMemo } from "react";

import type { OrgItem } from "../../../lib/types";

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

const read = (text: string, { path, start, end }: OrgItem): { name: ReactNode; progress: string[] } => {
  const listed = path[path.length - 1];
  // The list has UTF-8 offsets.
  const section = new TextDecoder().decode(new TextEncoder().encode(text).slice(start, end));
  if (!section.split("\n", 1)[0].includes(listed)) return { name: listed, progress: [] };
  const source = [...(text.match(SETTINGS) ?? []), section].join("\n");
  const children = findHeading($tw.wiki.parseText("text/x-org", source).tree)?.children;
  if (!children) return { name: listed, progress: [] };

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

/** The formatted name, and the counts of its `[1/3]` and `[50%]` cookies. */
export const useHeadingName = (heading: OrgItem | undefined) => {
  const text = heading && $tw.wiki.getTiddlerText(heading.file);
  return useMemo(
    () => (heading ? read(text ?? "", heading) : { name: undefined, progress: [] as string[] }),
    [heading, text],
  );
};
