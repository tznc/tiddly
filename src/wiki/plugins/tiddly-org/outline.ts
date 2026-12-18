/**
 * Org outline edits on a document's lines, for the source editor's keymap:
 * M-Up/M-Down move the subtree at the cursor past its sibling; M-Left/M-Right promote or demote
 * its heading. Each returns the lines to replace and the cursor's new line, or null for no change.
 */
export interface OutlineEdit {
  /** Replace `lines[start..end)` with `lines`. */
  start: number;
  end: number;
  lines: string[];
  cursor: number;
}

const level = (line: string | undefined): number =>
  line === undefined ? 0 : (/^(\*+)\s/.exec(line)?.[1].length ?? 0);

/** The heading line at or above `line`, or -1 before the first heading. */
const headingAt = (lines: string[], line: number): number => {
  for (let i = line; i >= 0; i--) if (level(lines[i])) return i;
  return -1;
};

/** The line after the subtree that starts at `head`; a final empty line (the file's last newline) stays out. */
const subtreeEnd = (lines: string[], head: number): number => {
  const own = level(lines[head]);
  const last = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  let i = head + 1;
  while (i < last && !(level(lines[i]) && level(lines[i]) <= own)) i++;
  return i;
};

export const moveSubtree = (
  lines: string[],
  line: number,
  dir: -1 | 1,
): OutlineEdit | null => {
  const head = headingAt(lines, line);
  if (head < 0) return null;
  const own = level(lines[head]);
  const end = subtreeEnd(lines, head);
  let other = -1;
  if (dir === 1) {
    if (level(lines[end]) === own) other = end;
  } else {
    for (let i = head - 1; i >= 0 && other < 0; i--) {
      if (level(lines[i]) && level(lines[i]) < own) break;
      if (level(lines[i]) === own) other = i;
    }
  }
  if (other < 0) return null;
  const [first, second] = dir === 1 ? [head, other] : [other, head];
  const secondEnd = subtreeEnd(lines, second);
  const moved = lines.slice(head, end);
  const passed =
    dir === 1 ? lines.slice(end, secondEnd) : lines.slice(other, head);
  const offset = line - head;
  return {
    start: first,
    end: secondEnd,
    lines: dir === 1 ? [...passed, ...moved] : [...moved, ...passed],
    cursor: (dir === 1 ? first + passed.length : first) + offset,
  };
};

export const shiftHeading = (
  lines: string[],
  line: number,
  delta: -1 | 1,
): OutlineEdit | null => {
  const head = headingAt(lines, line);
  if (head < 0 || level(lines[head]) + delta < 1) return null;
  const text = delta === 1 ? `*${lines[head]}` : lines[head].slice(1);
  return { start: head, end: head + 1, lines: [text], cursor: line };
};
