export type DiffLineOp = "equal" | "insert" | "delete";

export interface DiffLine {
  op: DiffLineOp;
  text: string;
}

export interface DiffHunk {
  op: DiffLineOp;
  text: string;
}

/**
 * Above this many (before-lines * after-lines) cells, the LCS table would be too large /
 * slow to build for an interactive preview. Falls back to a single delete-all/insert-all
 * diff -- still correct, just without line-level alignment.
 */
const MAX_DIFF_CELLS = 500_000;

/** Line-based LCS diff (classic dynamic-programming alignment), similar to `diff -u`. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;

  if (n * m > MAX_DIFF_CELLS) {
    const lines: DiffLine[] = [];
    for (const line of a) lines.push({ op: "delete", text: line });
    for (const line of b) lines.push({ op: "insert", text: line });
    return lines;
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ op: "equal", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ op: "delete", text: a[i] });
      i += 1;
    } else {
      lines.push({ op: "insert", text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    lines.push({ op: "delete", text: a[i] });
    i += 1;
  }
  while (j < m) {
    lines.push({ op: "insert", text: b[j] });
    j += 1;
  }
  return lines;
}

/** Merges consecutive same-op lines into one block, for block-level (rendered) diff display. */
export function groupDiffLines(lines: DiffLine[]): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  for (const line of lines) {
    const last = hunks[hunks.length - 1];
    if (last && last.op === line.op) {
      last.text += `\n${line.text}`;
    } else {
      hunks.push({ op: line.op, text: line.text });
    }
  }
  return hunks;
}
