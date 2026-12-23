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
  const re = /\[\[([^\]]+)\]\]|([^\s]+)/g;
  for (const match of value.matchAll(re)) {
    const token = (match[1] ?? match[2] ?? "").trim();
    if (token) parts.push(token);
  }
  return parts;
}

export function stringifyTwList(items: string[]): string {
  return items.map((item) => (item.includes(" ") ? `[[${item}]]` : item)).join(" ");
}

export function uniqueTags(tags: string[]): string[] {
  return Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean)));
}

export function mergeTagLists(base: string[], additions: string[]): string[] {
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
