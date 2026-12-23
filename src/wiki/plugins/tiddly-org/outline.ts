//@ lean-module org-outline

/**
 * Org outline edits on a document's lines, for the source editor's keymap:
 * M-Up/M-Down move the subtree at the cursor past its sibling; M-Left/M-Right promote or demote
 * its heading. Each returns the lines to replace and the cursor's new line, or null for no change.
 */
export interface OutlineEdit {
  /** Replace `lines[start..end)` with `lines`. */
  start: number; //@ type nat
  end: number; //@ type nat
  lines: string[];
  cursor: number;
}

//@ extern
const level = (line: string): number => /^(\*+)\s/.exec(line)?.[1].length ?? 0;

/** The heading line at or above `line`, or -1 before the first heading. */
const headingAt = (lines: string[], line: number): number => {
  //@ verify
  //@ requires 0 <= line && line < lines.length
  //@ ensures -1 <= \result && \result <= line
  //@ ensures forall(k: nat, \result < k && k <= line ==> level(lines[k]) === 0)
  let i = line;
  while (i >= 0 && level(lines[i]) === 0) {
    //@ invariant -1 <= i && i <= line
    //@ invariant forall(k: nat, i < k && k <= line ==> level(lines[k]) === 0)
    //@ decreases i + 1
    i--;
  }
  return i;
};

/** The line after the subtree that starts at `head`; a final empty line (the file's last newline) stays out. */
const subtreeEnd = (lines: string[], head: number): number => {
  //@ verify
  //@ requires 0 <= head && head < lines.length
  //@ ensures head < \result && \result <= lines.length
  //@ ensures \result === lines.length || level(lines[\result]) !== 0 || (\result === lines.length - 1 && lines[\result] === "")
  const own = level(lines[head]);
  const last = lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
  let i = head + 1;
  while (i < last && (level(lines[i]) === 0 || level(lines[i]) > own)) {
    //@ invariant head < i && i <= lines.length
    //@ decreases lines.length - i
    i++;
  }
  return i;
};

/** The heading before `head` at its level and under the same parent, or -1. */
const siblingAbove = (lines: string[], head: number): number => {
  //@ verify
  //@ requires 0 <= head && head < lines.length
  //@ ensures -1 <= \result && \result < head
  const own = level(lines[head]);
  let i = head - 1;
  while (i >= 0 && (level(lines[i]) === 0 || level(lines[i]) > own)) {
    //@ invariant -1 <= i && i < head
    //@ decreases i + 1
    i--;
  }
  return i >= 0 && level(lines[i]) === own ? i : -1;
};

/** Swaps lines `start` to `mid` with lines `mid` to `end`. */
const swapSections = (lines: string[], start: number, mid: number, end: number, cursor: number): OutlineEdit => {
  //@ verify
  //@ type start nat
  //@ type mid nat
  //@ type end nat
  //@ requires start <= mid && mid <= end && end <= lines.length
  //@ ensures \result.start === start && \result.end === end && \result.cursor === cursor
  //@ ensures perm(\result.lines, lines.slice(start, end))
  //@ ensures forall(k: nat, start <= k && k < mid ==> \result.lines[k - start + (end - mid)] === lines[k])
  //@ ensures forall(k: nat, mid <= k && k < end ==> \result.lines[k - mid] === lines[k])
  return { start, end, lines: [...lines.slice(mid, end), ...lines.slice(start, mid)], cursor };
};

export const moveSubtree = (lines: string[], line: number, dir: -1 | 1): OutlineEdit | null => {
  //@ verify
  //@ requires 0 <= line && line < lines.length
  //@ ensures \result !== null ==> \result.start <= \result.end && \result.end <= lines.length
  //@ ensures \result !== null ==> perm(\result.lines, lines.slice(\result.start, \result.end))
  //@ ensures \result !== null && lines[line] !== "" ==> \result.lines[\result.cursor - \result.start] === lines[line]
  const head = headingAt(lines, line);
  if (head < 0) return null;
  const end = subtreeEnd(lines, head);
  if (dir === 1) {
    if (end === lines.length || level(lines[end]) !== level(lines[head])) return null;
    const nextEnd = subtreeEnd(lines, end);
    return swapSections(lines, head, end, nextEnd, line + (nextEnd - end));
  }
  const above = siblingAbove(lines, head);
  if (above < 0) return null;
  return swapSections(lines, above, head, end, line - (head - above));
};

export const shiftHeading = (lines: string[], line: number, delta: -1 | 1): OutlineEdit | null => {
  const head = headingAt(lines, line);
  if (head < 0 || level(lines[head]) + delta < 1) return null;
  const text = delta === 1 ? `*${lines[head]}` : lines[head].slice(1);
  return { start: head, end: head + 1, lines: [text], cursor: line };
};
