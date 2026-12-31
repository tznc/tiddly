//@ lean-module history-diff

import { isWholeBlock, markdownUnits, MIN_SHARED, words } from "./diff-units";

export type DiffOp = "equal" | "insert" | "delete";

export interface DiffToken {
  op: DiffOp;
  text: string;
}

export type DiffLine = DiffToken;
export type CharDiffToken = DiffToken;

/**
 * Above this many (before-tokens * after-tokens) cells, the LCS table would be too large /
 * slow to build for an interactive preview. Falls back to a single delete-all/insert-all
 * diff -- still correct, just without alignment.
 */
const MAX_DIFF_CELLS = 500_000;

/**
 * LCS suffix-length table: `dp[i][j]` is the LCS length of `a[i..]` and `b[j..]`.
 * Out of the verification model (nested `Array.from` / `fill`): `diffTokens`'s proof does
 * not depend on the table's values, only on how it walks `a` and `b`.
 */
//@ extern
function lcsTable(a: string[], b: string[]): number[][] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  return dp;
}

/** Classic LCS dynamic-programming token alignment, shared by the line- and word-level diffs. */
function diffTokens(a: string[], b: string[]): DiffToken[] {
  //@ verify
  //@ ensures beforeSide(\result) === a
  //@ ensures afterSide(\result) === b
  //@ type i nat
  //@ type j nat
  const n = a.length;
  const m = b.length;

  if (n * m > MAX_DIFF_CELLS) {
    const tokens: DiffToken[] = [];
    let i = 0;
    while (i < n) {
      //@ invariant i <= n
      //@ invariant beforeSide(tokens) === a.slice(0, i)
      //@ invariant afterSide(tokens) === []
      //@ decreases n - i
      tokens.push({ op: "delete", text: a[i] });
      i += 1;
    }
    let j = 0;
    while (j < m) {
      //@ invariant j <= m
      //@ invariant beforeSide(tokens) === a
      //@ invariant afterSide(tokens) === b.slice(0, j)
      //@ decreases m - j
      tokens.push({ op: "insert", text: b[j] });
      j += 1;
    }
    return tokens;
  }

  const dp = lcsTable(a, b);

  const tokens: DiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    //@ invariant i <= n && j <= m
    //@ invariant beforeSide(tokens) === a.slice(0, i)
    //@ invariant afterSide(tokens) === b.slice(0, j)
    //@ decreases n + m - i - j
    if (a[i] === b[j]) {
      tokens.push({ op: "equal", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      tokens.push({ op: "delete", text: a[i] });
      i += 1;
    } else {
      tokens.push({ op: "insert", text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    //@ invariant i <= n && j <= m
    //@ invariant beforeSide(tokens) === a.slice(0, i)
    //@ invariant afterSide(tokens) === b.slice(0, j)
    //@ decreases n - i
    tokens.push({ op: "delete", text: a[i] });
    i += 1;
  }
  while (j < m) {
    //@ invariant i === n && j <= m
    //@ invariant beforeSide(tokens) === a
    //@ invariant afterSide(tokens) === b.slice(0, j)
    //@ decreases m - j
    tokens.push({ op: "insert", text: b[j] });
    j += 1;
  }
  return tokens;
}

/**
 * `diffTokens` on what lies between the first and last tokens that both texts share. An edit leaves
 * most of a long note at those two ends, which needs no table.
 */
function diffTrimmed(a: string[], b: string[], anchor = true): DiffToken[] {
  const shortest = Math.min(a.length, b.length);
  let head = 0;
  while (head < shortest && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < shortest - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const [was, is] = [a, b].map((side) => side.slice(head, side.length - tail));
  const middle = anchor && was.length * is.length > MAX_DIFF_CELLS ? diffByAnchors(was, is) : diffTokens(was, is);
  const equal = (text: string): DiffToken => ({ op: "equal", text });
  return [...a.slice(0, head).map(equal), ...middle, ...a.slice(a.length - tail).map(equal)];
}

/** A token at `i` in one text and `j` in the other, and the pair before it. */
interface Anchor {
  i: number;
  j: number;
  prev?: Anchor;
}

/**
 * For edits too far apart for one table: keeps the tokens that occur once in each text, as many as
 * are in the same order (patience diff), and compares what lies between them.
 */
function diffByAnchors(a: string[], b: string[]): DiffToken[] {
  // Where each token is, or -1 when it occurs more than once.
  const places = (side: string[]) => {
    const at = new Map<string, number>();
    side.forEach((text, i) => at.set(text, at.has(text) ? -1 : i));
    return at;
  };
  const inB = places(b);
  // `ends[k]` is the last pair of the best run of k + 1 pairs found so far.
  const ends: Anchor[] = [];
  for (const [text, i] of places(a)) {
    const j = inB.get(text) ?? -1;
    if (i < 0 || j < 0) continue;
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (ends[mid].j < j) low = mid + 1;
      else high = mid;
    }
    ends[low] = { i, j, prev: ends[low - 1] };
  }
  const anchors: Anchor[] = [{ i: a.length, j: b.length }];
  for (let link = ends[ends.length - 1]; link; link = link.prev!) anchors.push(link);
  const tokens: DiffToken[] = [];
  let i = 0;
  let j = 0;
  for (const next of anchors.reverse()) {
    for (const token of diffTrimmed(a.slice(i, next.i), b.slice(j, next.j), false)) tokens.push(token);
    if (next.i < a.length) tokens.push({ op: "equal", text: a[next.i] });
    i = next.i + 1;
    j = next.j + 1;
  }
  return tokens;
}

/** Line-based LCS diff (classic dynamic-programming alignment), similar to `diff -u`. */
export function diffLines(before: string, after: string): DiffLine[] {
  return diffTrimmed(before.split("\n"), after.split("\n"));
}

/** Merges consecutive same-op tokens into one, so a run of changed characters renders as a
 * single highlighted span instead of one `<ins>`/`<del>` per character. */
function mergeAdjacentTokens(tokens: DiffToken[]): DiffToken[] {
  const merged: DiffToken[] = [];
  for (const token of tokens) {
    const last = merged[merged.length - 1];
    if (last && last.op === token.op) {
      last.text += token.text;
    } else {
      merged.push({ ...token });
    }
  }
  return merged;
}

/** Word-based LCS diff for highlighting what changed within a line or a paragraph. Spaces and
 * punctuation are tokens too, and text written without spaces is split as well. */
export function diffChars(before: string, after: string): CharDiffToken[] {
  const a = words(before);
  const b = words(after);
  if (a.length * b.length > MAX_DIFF_CELLS) {
    // Each line keeps its newline, so the tokens still add up to the two texts.
    const [was, is] = [before, after].map((text) => text.split(/(?<=\n)/));
    // A single line has nothing smaller to match, and would come back here for ever.
    if (was.length > 1 || is.length > 1) return mergeAdjacentTokens(diffByLine(was, is));
  }
  return mergeAdjacentTokens(diffTrimmed(a, b));
}

/** For a paragraph too large for one word table: matches its lines, then compares the words of
 * each changed line with the line that took its place. */
function diffByLine(before: string[], after: string[]): DiffToken[] {
  const lines = diffTrimmed(before, after);
  const tokens: DiffToken[] = [];
  let deletes: string[] = [];
  let inserts: string[] = [];
  const flush = (): void => {
    for (let i = 0; i < Math.max(deletes.length, inserts.length); i += 1) {
      // One by one: a very long line has more tokens than one call takes arguments.
      for (const token of diffChars(deletes[i] ?? "", inserts[i] ?? "")) tokens.push(token);
    }
    deletes = [];
    inserts = [];
  };
  for (const line of lines) {
    if (line.op === "delete") deletes.push(line.text);
    else if (line.op === "insert") inserts.push(line.text);
    else {
      flush();
      tokens.push(line);
    }
  }
  flush();
  return tokens;
}

export type ChangeBlock =
  | { kind: "context"; text: string }
  | { kind: "added"; text: string }
  | { kind: "removed"; text: string }
  /** `lines` is set for a Markdown code block, list or table, which is compared line by line. */
  | { kind: "modified"; before: string; after: string; chars: CharDiffToken[]; lines?: ChangeBlock[] };

/** The change between a removed line (or unit) and the added one that took its place. */
function pairBlocks(before: string, after: string, markdown: boolean): ChangeBlock[] {
  if (before === after) return [{ kind: "context", text: before }];
  const apart: ChangeBlock[] = [
    { kind: "removed", text: before },
    { kind: "added", text: after },
  ];
  if (markdown && (isWholeBlock(before) || isWholeBlock(after))) {
    // A line in both, such as the one a new list sits under, has not changed: compare line by line.
    const kept = new Set(after.split("\n"));
    const sharesLine = before.split("\n").some((line) => line.trim() && kept.has(line));
    const code = [before, after].some((unit) => /^(\s*(```|~~~)| {4}|\t)/.test(unit));
    if (!(isWholeBlock(before) && isWholeBlock(after)) && (code || !sharesLine)) return apart;
    return [{ kind: "modified", before, after, chars: [], lines: buildChangeBlocks(before, after) }];
  }
  const chars = diffChars(before, after);
  const shared = chars.reduce((sum, token) => sum + (token.op === "equal" ? token.text.length : 0), 0);
  if ((2 * shared) / (before.length + after.length) < MIN_SHARED) return apart;
  return [{ kind: "modified", before, after, chars }];
}

/**
 * Builds a full-document change list: every line of `after` is represented (nothing is
 * omitted), with unchanged runs kept as `context` and whole added/removed runs kept as
 * `added`/`removed`. A line replaced by another line (a delete followed by an insert) is paired:
 * one `modified` entry with a word diff when the two are alike, else the old one and the new one.
 * For Markdown the unit is not a line but a paragraph, code block, list or table.
 */
export function buildChangeBlocks(before: string, after: string, markdown = false): ChangeBlock[] {
  // An empty text has no lines: without this, the first version starts with a removed blank one.
  const split = (text: string): string[] => (markdown ? markdownUnits(text) : text ? text.split("\n") : []);
  const separator = markdown ? "\n\n" : "\n";
  const lines = diffTrimmed(split(before), split(after));
  const blocks: ChangeBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const op = lines[i].op;
    if (op === "equal") {
      const collected: string[] = [];
      while (i < lines.length && lines[i].op === "equal") {
        collected.push(lines[i].text);
        i += 1;
      }
      blocks.push({ kind: "context", text: collected.join(separator) });
      continue;
    }
    if (op === "insert") {
      const collected: string[] = [];
      while (i < lines.length && lines[i].op === "insert") {
        collected.push(lines[i].text);
        i += 1;
      }
      blocks.push({ kind: "added", text: collected.join(separator) });
      continue;
    }
    // A run of deletes, possibly immediately followed by a run of inserts -- pair them
    // 1:1 as line-level modifications; anything left over is a pure removal/addition.
    const deletes: string[] = [];
    while (i < lines.length && lines[i].op === "delete") {
      deletes.push(lines[i].text);
      i += 1;
    }
    const inserts: string[] = [];
    while (i < lines.length && lines[i].op === "insert") {
      inserts.push(lines[i].text);
      i += 1;
    }
    const pairCount = Math.min(deletes.length, inserts.length);
    for (let p = 0; p < pairCount; p += 1) {
      blocks.push(...pairBlocks(deletes[p], inserts[p], markdown));
    }
    if (deletes.length > pairCount) {
      blocks.push({ kind: "removed", text: deletes.slice(pairCount).join(separator) });
    }
    if (inserts.length > pairCount) {
      blocks.push({ kind: "added", text: inserts.slice(pairCount).join(separator) });
    }
  }
  return blocks;
}

/** TiddlyWiki's tag list: separated by spaces, with [[brackets]] around a tag that has one. */
const tagList = (tags = ""): string[] => Array.from(tags.matchAll(/\[\[(.*?)\]\]|(\S+)/g), (m) => m[1] ?? m[2]);

export function tagChanges(before = "", after = ""): { added: string[]; removed: string[] } {
  const [was, is] = [tagList(before), tagList(after)];
  return { added: is.filter((tag) => !was.includes(tag)), removed: was.filter((tag) => !is.includes(tag)) };
}

/** A line without the Markdown or wikitext mark that makes it a heading, list item or quote. */
const unmarked = (line: string): string =>
  line.replace(/^\s*(?:[#*;:!>-]+|\+|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, "").trim();

/** The first line that `block` adds. A lone mark or letter says too little, so the changed line stands for it. */
const addedWords = (block: ChangeBlock): string | undefined => {
  const firstLine = (text: string) => text.split("\n").map(unmarked).find(Boolean);
  if (block.kind === "added") return firstLine(block.text);
  if (block.kind !== "modified") return undefined;
  const inserted = block.chars.filter((token) => token.op === "insert").map((token) => token.text);
  const words = firstLine(inserted.filter((text) => /[\p{L}\p{N}]{2}/u.test(text)).join("\n"));
  return words ?? (inserted.some((text) => text.trim()) ? firstLine(block.after) : undefined);
};

/** One line on what a version changed, against the version before it. */
export function summarizeChange(
  before: Record<string, string>,
  after: Record<string, string>,
  markdown: boolean,
): string {
  const [was, is] = [before.text ?? "", after.text ?? ""];
  if (was === is) {
    const { added, removed } = tagChanges(before.tags, after.tags);
    return added.length + removed.length > 0 ? "Tags changed" : "No text change";
  }
  if (/^image\/|^application\/(pdf|vnd\.excalidraw)/.test(after.type ?? "")) return "Content changed";
  const leaves = (blocks: ChangeBlock[]): ChangeBlock[] =>
    blocks.flatMap((block) => (block.kind === "modified" && block.lines ? leaves(block.lines) : [block]));
  let removedLines = 0;
  let removedWords = false;
  for (const block of leaves(buildChangeBlocks(was, is, markdown))) {
    if (block.kind === "removed") removedLines += block.text.split("\n").filter((line) => line.trim()).length;
    if (block.kind === "modified") removedWords ||= block.chars.some((t) => t.op === "delete" && t.text.trim());
    const first = addedWords(block);
    // A list row is one line: CSS cuts it, and this keeps a huge paragraph out of the page.
    if (first) return `+ ${first.slice(0, 200)}`;
  }
  if (removedLines > 0) return `${removedLines} ${removedLines === 1 ? "line" : "lines"} removed`;
  return removedWords ? "Words removed" : "Spacing changed";
}
