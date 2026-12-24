//@ lean-module board-move-lines

/** Moves lines `start` to `end` before line `to`, with `lead` above them. */
export const moveLines = (lines: string[], start: number, end: number, to: number, lead: string[]): string[] => {
  //@ verify
  //@ type start nat
  //@ type end nat
  //@ type to nat
  //@ requires start <= end && end <= lines.length && to <= lines.length
  //@ requires to <= start || to >= end
  //@ ensures perm(\result, lines.concat(lead))
  const block = [...lead, ...lines.slice(start, end)];
  if (to <= start) return [...lines.slice(0, to), ...block, ...lines.slice(to, start), ...lines.slice(end)];
  return [...lines.slice(0, start), ...lines.slice(end, to), ...block, ...lines.slice(to)];
};
