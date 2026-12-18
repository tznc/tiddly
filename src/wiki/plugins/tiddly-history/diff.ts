//@ lean-module history-diff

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

/** Line-based LCS diff (classic dynamic-programming alignment), similar to `diff -u`. */
export function diffLines(before: string, after: string): DiffLine[] {
  return diffTokens(before.split("\n"), after.split("\n"));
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

/** Character-based LCS diff for highlighting exactly which characters changed within a line
 * -- a typo fix or a one-word swap stays a tight highlight instead of the whole line/word. */
export function diffChars(before: string, after: string): CharDiffToken[] {
  return mergeAdjacentTokens(diffTokens(Array.from(before), Array.from(after)));
}

export type ChangeBlock =
  | { kind: "context"; text: string }
  | { kind: "added"; text: string }
  | { kind: "removed"; text: string }
  | { kind: "modified"; before: string; after: string; chars: CharDiffToken[] };

/**
 * Builds a full-document change list: every line of `after` is represented (nothing is
 * omitted), with unchanged runs kept as `context`, whole added/removed lines/paragraphs
 * kept as `added`/`removed`, and a line replaced by another line (a delete immediately
 * followed by an insert) paired into a single `modified` entry carrying a character-level
 * diff so the specific changed characters can be highlighted, not just the whole line.
 */
export function buildChangeBlocks(before: string, after: string): ChangeBlock[] {
  const lines = diffLines(before, after);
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
      blocks.push({ kind: "context", text: collected.join("\n") });
      continue;
    }
    if (op === "insert") {
      const collected: string[] = [];
      while (i < lines.length && lines[i].op === "insert") {
        collected.push(lines[i].text);
        i += 1;
      }
      blocks.push({ kind: "added", text: collected.join("\n") });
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
      blocks.push({
        kind: "modified",
        before: deletes[p],
        after: inserts[p],
        chars: diffChars(deletes[p], inserts[p]),
      });
    }
    if (deletes.length > pairCount) {
      blocks.push({ kind: "removed", text: deletes.slice(pairCount).join("\n") });
    }
    if (inserts.length > pairCount) {
      blocks.push({ kind: "added", text: inserts.slice(pairCount).join("\n") });
    }
  }
  return blocks;
}
