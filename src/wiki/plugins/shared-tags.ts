//@ lean-module shared-tags

export interface TagTreeNode {
  name: string;
  path: string;
  directCount: number;
  totalCount: number;
  titles: string[];
  children: TagTreeNode[];
}

interface MutableTagTreeNode {
  name: string;
  path: string;
  directTitles: Set<string>;
  totalTitles: Set<string>;
  children: Map<string, MutableTagTreeNode>;
}

export function parseTwList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value !== "string") return [];

  const parts: string[] = [];
  // The same as TiddlyWiki's own parseStringArray, so a name can hold brackets.
  const re = /(?:^|[^\S\xA0])\[\[(.*?)\]\](?=[^\S\xA0]|$)|([\S\xA0]+)/gm;
  for (const match of value.matchAll(re)) {
    const token = (match[1] ?? match[2] ?? "").trim();
    if (token) parts.push(token);
  }
  return parts;
}

export function stringifyTwList(items: string[]): string {
  return items.map((item) => (/[^\S\xA0]/.test(item) ? `[[${item}]]` : item)).join(" ");
}

/** Set for a name that a list cannot hold, such as `a]] b`. */
export function bracketProblem(name: string): string | undefined {
  const read = parseTwList(stringifyTwList([name]));
  return read.length === 1 && read[0] === name ? undefined : "A tag cannot hold these brackets.";
}

//@ extern
function trimTag(tag: string): string {
  return tag.trim();
}

export function uniqueTags(tags: string[]): string[] {
  //@ verify
  //@ ensures forall(t: string, \result.includes(t) <==> t !== "" && exists(tag: string, tags.includes(tag) && trimTag(tag) === t))
  //@ ensures forall(i: nat, forall(j: nat, i < j && j < \result.length ==> \result[i] !== \result[j]))
  return [...new Set(tags.map((tag) => trimTag(tag)).filter((tag) => tag !== ""))];
}

export function mergeTagLists(base: string[], additions: string[]): string[] {
  //@ verify
  //@ ensures forall(t: string, \result.includes(t) <==> t !== "" && exists(tag: string, (base.includes(tag) || additions.includes(tag)) && trimTag(tag) === t))
  return uniqueTags([...base, ...additions]);
}

function makeNode(name: string, path: string): MutableTagTreeNode {
  return {
    name,
    path,
    directTitles: new Set<string>(),
    totalTitles: new Set<string>(),
    children: new Map<string, MutableTagTreeNode>(),
  };
}

export function buildTagTree(tagToTitles: Map<string, string[]>): TagTreeNode[] {
  const roots = new Map<string, MutableTagTreeNode>();

  for (const [fullTag, titles] of tagToTitles.entries()) {
    const cleanTag = fullTag.trim();
    if (!cleanTag) continue;

    const segments = cleanTag
      .split("/")
      .map((seg) => seg.trim())
      .filter(Boolean);
    if (segments.length === 0) continue;

    let currentMap = roots;
    let currentPath = "";
    let currentNode: MutableTagTreeNode | null = null;

    for (const segment of segments) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      if (!currentMap.has(segment)) currentMap.set(segment, makeNode(segment, currentPath));
      currentNode = currentMap.get(segment)!;
      for (const title of titles) currentNode.totalTitles.add(title);
      currentMap = currentNode.children;
    }

    if (currentNode) {
      for (const title of titles) currentNode.directTitles.add(title);
    }
  }

  const toReadonly = (nodes: Map<string, MutableTagTreeNode>): TagTreeNode[] => {
    return Array.from(nodes.values())
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((node) => ({
        name: node?.name ?? "",
        path: node.path,
        directCount: node.directTitles.size,
        totalCount: node.totalTitles.size,
        titles: Array.from(node.totalTitles).sort((a, b) => a.localeCompare(b)),
        children: toReadonly(node.children),
      }));
  };

  return toReadonly(roots);
}
