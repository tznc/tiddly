// A three-way merge of a note that changed outside with what the editor holds. A document is read as a
// list of tokens: a word, a sign, or the start or end of a node. A token takes as many positions as it
// has characters, or one, so a range of tokens is a range of the document.
import { Fragment, type Node, Slice } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

type Token = { key: string; pos: number; size: number; depth: number; open?: Node };
/** Tokens `a` to `b` of the old list became tokens `c` to `d` of the new one. */
type Hunk = { a: number; b: number; c: number; d: number; slice?: Slice };

function tokens(doc: Node, split = (word: string) => [word]): Token[] {
  const list: Token[] = [];
  const read = (parent: Node, start: number, depth: number) =>
    parent.forEach((node, offset) => {
      let pos = start + offset;
      if (node.isText) {
        const marks = JSON.stringify(node.marks);
        for (const word of (node.text!.match(/[\p{L}\p{N}]+|[^]/gu) ?? []).flatMap(split)) {
          list.push({ key: word + marks, pos, depth, size: word.length });
          pos += word.length;
        }
      } else if (node.isLeaf) list.push({ key: JSON.stringify(node), pos, depth, size: 1 });
      else {
        list.push({ key: `<${node.type.name}`, pos, depth, size: 1, open: node });
        read(node, pos + 1, depth + 1);
        list.push({ key: `>${node.type.name}`, pos: pos + node.nodeSize - 1, depth: depth + 1, size: 1 });
      }
    });
  read(doc, 0, 0);
  return list;
}

/** Lines of text that both lists have, in the order of both: fixed points in a long note. */
function anchors(from: Token[], to: Token[]) {
  const lines = (list: Token[]) => {
    const found = new Map<string, { start: number; end: number }>();
    let start = -1;
    let key = "";
    list.forEach((token, i) => {
      if (token.open?.isTextblock) [start, key] = [i, ""];
      if (start < 0) return;
      key += token.key;
      if (token.key !== `>${list[start].open!.type.name}`) return;
      found.set(key, { start, end: i + 1 });
      start = -1;
    });
    return found;
  };
  const there = lines(to);
  let last = 0;
  return [...lines(from)].flatMap(([key, a]) => {
    const b = there.get(key);
    if (!b || b.start < last) return [];
    last = b.end;
    return [{ a, b }];
  });
}

/** The pairs of equal tokens, scored by their length. A change that starts or ends between blocks costs
 * less, so an added block is read as a whole block and not as the end of one and the start of the next. */
function pairs(from: Token[], to: Token[]): [number, number][] {
  let first = 0;
  while (first < from.length && from[first].key === to[first]?.key) first++;
  let tail = 0;
  while (tail < Math.min(from.length, to.length) - first && from.at(-1 - tail)!.key === to.at(-1 - tail)!.key) tail++;
  // A little of the common ends stays in the search, so that a change can move to a block's edge.
  first = Math.max(0, first - 24);
  tail = Math.max(0, tail - 24);
  const n = from.length - first - tail;
  const m = to.length - first - tail;
  const found: [number, number][] = from.slice(0, first).map((_, i) => [i, i]);
  // A long way between the first and the last change is searched in parts, from one unchanged line to the next.
  if (n * m > 4e5) {
    const [middle, other] = [from.slice(first, first + n), to.slice(first, first + m)];
    let [i, j] = [0, 0];
    const part = (a: number, b: number) => {
      for (const [x, y] of pairs(middle.slice(i, a), other.slice(j, b))) found.push([first + i + x, first + j + y]);
    };
    const fixed = anchors(middle, other);
    for (const { a, b } of fixed) {
      part(a.start, b.start);
      for (let k = 0; k < a.end - a.start; k++) found.push([first + a.start + k, first + b.start + k]);
      [i, j] = [a.end, b.end];
    }
    // With no such line, as when another program rewrote every line, it stays one change.
    if (fixed.length) part(n, m);
  } else {
    const width = m + 1;
    const best = [new Float32Array((n + 1) * width), new Float32Array((n + 1) * width)];
    const step = new Uint8Array(2 * (n + 1) * width);
    const between = (i: number) => i === from.length || from[i].open || from[i - 1]?.key[0] === ">";
    const cost = (i: number) => (between(first + i) ? 0.9 + (from[first + i]?.depth ?? 0) / 100 : 0.99);
    for (let i = n; i >= 0; i--) {
      for (let j = m; j >= 0; j--) {
        const at = i * width + j;
        for (let changing = 0; changing < 2; changing++) {
          let score = i === n && j === m ? 0 : -Infinity;
          let move = 0;
          const take = (value: number, by: number) => value > score && ((score = value), (move = by));
          if (i < n && j < m && from[first + i].key === to[first + j].key) {
            take(best[0][at + width + 1] + from[first + i].size - (changing ? cost(i) : 0), 1);
          }
          const open = changing ? 0 : cost(i);
          if (i < n) take(best[1][at + width] - open, 2);
          if (j < m) take(best[1][at + 1] - open, 3);
          best[changing][at] = score;
          step[2 * at + changing] = move;
        }
      }
    }
    for (let i = 0, j = 0, changing = 0; i < n || j < m; ) {
      const move = step[2 * (i * width + j) + changing];
      changing = move === 1 ? 0 : 1;
      if (move === 1) found.push([first + i++, first + j++]);
      else if (move === 2) i++;
      else j++;
    }
  }
  for (let k = tail; k > 0; k--) found.push([from.length - k, to.length - k]);
  return found;
}

function hunks(from: Token[], to: Token[], found: [number, number][]): Hunk[] {
  const list: Hunk[] = [];
  let a = 0;
  let c = 0;
  for (const [i, j] of [...found, [from.length, to.length]]) {
    // Removing an empty line can read as a join with the next one. It is read as the line removed, so what I
    // typed in it stays in it.
    let k = 0;
    while (
      i > a &&
      from[a].key[0] === ">" &&
      from[a - k].key[0] !== "<" &&
      from[a - k - 1]?.key === from[i - k - 1].key
    )
      k++;
    if (k && from[a - k].key[0] === "<") {
      list.push({ a: a - k, b: i - k, c: c - k, d: c - k });
      if (j > c) list.push({ a: i, b: i, c, d: j });
    } else if (i > a || j > c) list.push({ a, b: i, c, d: j });
    a = i + 1;
    c = j + 1;
  }
  return list;
}

type Doc = ReturnType<typeof read>;

/** Splits a word that is the last word of one block and the first of another: I joined the two. */
function joined({ list }: Doc) {
  const word = (token: Token, at: boolean) => (at ? [token.key.slice(0, token.size)] : []);
  const ends = new Set(list.flatMap((token, i) => word(token, list[i + 1]?.key[0] === ">")));
  const starts = new Set(list.flatMap((token, i) => word(token, !!list[i - 1]?.open)));
  return (text: string) => {
    for (let k = 1; k < text.length; k++) {
      if (ends.has(text.slice(0, k)) && starts.has(text.slice(k))) return [text.slice(0, k), text.slice(k)];
    }
    return [text];
  };
}

/** `doc` as tokens, with the position of each. */
function read(doc: Node, split?: (word: string) => string[]) {
  const list = tokens(doc, split);
  const at = (i: number) => list[i]?.pos ?? doc.content.size;
  const index = new Map(list.map((token, i) => [token.pos, i]));
  index.set(doc.content.size, list.length);
  return { doc, list, at, index };
}

/** The whole sibling blocks that hold tokens `a` to `b`: for a place between two blocks, both of them. */
function blocks({ doc, at }: Doc, a: number, b: number) {
  const $from = doc.resolve(at(a));
  const range = $from.blockRange(doc.resolve(at(Math.max(a, b))), (parent) => !parent.isTextblock);
  return range!;
}

const overlap = (x: Hunk, y: Hunk) => x.a < y.b && y.a < x.b;

/** The nodes that a run of tokens closes and opens without their other end. A split or a join does both
 * to one node, which changes nothing here. */
function ends(tokens: Token[]): string {
  const open: string[] = [];
  const closed: string[] = [];
  for (const { key, open: node } of tokens) {
    if (node) open.push(key.slice(1));
    else if (key[0] === ">" && !open.pop()) closed.push(key.slice(1));
  }
  while (open.length && closed.length && open[0] === closed.at(-1)) {
    open.shift();
    closed.pop();
  }
  return `${open}/${closed}`;
}

/** Widens each change that moves the edge of a node, such as a quote that was removed, to whole blocks. Such
 * a change in halves would not fit a document that also has typing in it. */
function whole(base: Doc, other: Doc, changes: Hunk[]): Hunk[] {
  const list = [...changes];
  for (let k = 0; k < list.length; k++) {
    const { a, b, c, d } = list[k];
    if (ends(base.list.slice(a, b)) === ends(other.list.slice(c, d))) continue;
    const { start, end } = blocks(base, a, b);
    let [from, to] = [Math.min(a, base.index.get(start)!), Math.max(b, base.index.get(end)!)];
    // Whole blocks that still do not fit are one end of a longer change, such as two lists that became one.
    const near = from === a && to === b ? (list[k + 1] ?? list[k - 1]) : undefined;
    if (near) [from, to] = [Math.min(from, near.a), Math.max(to, near.b)];
    const inside = list.filter((x) => x.a <= to && x.b >= from);
    from = Math.min(from, ...inside.map((x) => x.a));
    to = Math.max(to, ...inside.map((x) => x.b));
    if (from === a && to === b) continue;
    // Its place in the other document, by the changes before it and up to its end.
    list.splice(list.indexOf(inside[0]), inside.length, {
      a: from,
      b: to,
      c: move(changes, from, false),
      d: move(changes, to, true),
    });
    k = -1;
  }
  return list;
}

/** True when two additions fill the same empty line. */
const touch = (x: Hunk, y: Hunk, { list }: Doc) =>
  x.a === x.b && y.a === y.b && x.a === y.a && !!list[x.a - 1]?.open?.isTextblock && list[x.a].key[0] === ">";

/** Where token `i` of the old list is in the new one. At a hunk, `after` picks the side of it. */
function move(list: Hunk[], i: number, after: boolean): number {
  let shift = 0;
  for (const hunk of list) {
    if (hunk.a > i || (hunk.a === i && !after)) break;
    if (hunk.b > i) return after ? hunk.d : hunk.c;
    shift = hunk.d - hunk.b;
  }
  return i + shift;
}

/** A change that clashes with typing, as a second block: `theirs` of the blocks that both changed, put
 * after mine. In a list it is an item of its own, or a paragraph of an item would be lost on save. */
function copyAfter(base: Doc, their: Doc, all: Hunk[], a: number, b: number): Hunk {
  let { start, end, depth, $from } = blocks(base, a, b);
  let item: Node | undefined;
  while (depth && /^(listItem|taskItem|tableRow)$/.test($from.node(depth).type.name)) {
    if ($from.node(depth).type.name !== "tableRow") item = $from.node(depth);
    [start, end] = [$from.before(depth), $from.after(depth)];
    depth--;
  }
  const [from, to] = [base.index.get(start)!, base.index.get(end)!];
  // What theirs added right before the block is a change of its own.
  const c = all.find((x) => x.a === from && x.b === from)?.d ?? move(all, from, false);
  const d = move(all, to, false);
  let slice = their.doc.slice(their.at(c), their.at(d));
  // Only the item's own line: the items under it did not change.
  const own = their.doc.nodeAt(their.at(c));
  const line = own?.firstChild ? their.at(c) + 1 + own.firstChild.nodeSize : 0;
  if (own && own.type === item?.type && all.every((x) => x.a >= to || x.b <= from || their.at(x.d) <= line)) {
    slice = new Slice(Fragment.from(own.copy(Fragment.from(own.firstChild!))), 0, 0);
  }
  return { a: from, b: to, c, d, slice };
}

/** A deletion that reaches into typing still takes the blocks that have none of it. */
function deletedAround(base: Doc, change: Hunk, typed: Hunk[]): Hunk[] {
  const { parent, startIndex, endIndex, start } = blocks(base, change.a, change.b - 1);
  const list: Hunk[] = [];
  let pos = start;
  for (let i = startIndex; i < endIndex; i++) {
    const [a, b] = [base.index.get(pos)!, base.index.get((pos += parent.child(i).nodeSize))!];
    const block = { a, b, c: change.c, d: change.c };
    if (a >= change.a - 1 && b <= change.b + 1 && !typed.some((own) => overlap(block, own))) list.push(block);
  }
  return list;
}

/** `doc` without the empty line that the editor keeps below a list, a table or code, which `saved` does not
 * hold. What is added at the end goes above it, or Undo would take it away with the line. */
export function ownText(doc: Node, saved: Node): Node {
  const blank = (node: Node) => node.lastChild!.type.name === "paragraph" && !node.lastChild!.content.size;
  return blank(doc) && !blank(saved) ? doc.cut(0, doc.content.size - 2) : doc;
}

/** Makes the changes from `saved` to `theirs` in the document of `tr`, which is `saved` with typing on top.
 * Where both changed the same words, both blocks stay, mine first. */
export function mergeOutside(tr: Transaction, saved: Node, theirs: Node): void {
  const base = read(saved);
  const their = read(theirs);
  const mine = read(ownText(tr.doc, saved), joined(base));
  const kept = pairs(base.list, their.list);
  const typed = whole(base, mine, hunks(base.list, mine.list, pairs(base.list, mine.list)));
  const all = whole(base, their, hunks(base.list, their.list, kept));

  // The same change on both sides is made once.
  const same = (x: Hunk, y: Hunk) =>
    x.a === y.a &&
    x.b === y.b &&
    x.d - x.c === y.d - y.c &&
    their.list.slice(x.c, x.d).every((token, i) => token.key === mine.list[y.c + i].key);
  let changes = all.filter((change) => !typed.some((own) => same(change, own)));

  // A change typed into a line that I emptied: put there, my Undo would take it away with the empty line.
  const line = (a: number, b: number) => base.list[a - 1]?.open?.isTextblock && base.list[b]?.key[0] === ">";
  const emptied = (x: Hunk, own: Hunk) =>
    own.a < own.b && own.c === own.d && line(own.a, own.b) && x.a >= own.a && x.b <= own.b;

  for (let k = 0; k < changes.length; k++) {
    const change = changes[k];
    const clash = typed.filter((own) => overlap(change, own) || touch(own, change, base) || emptied(change, own));
    if (change.slice || !clash.length) continue;
    let put: Hunk[];
    if (change.c === change.d) {
      put = deletedAround(base, change, typed);
      put.forEach((hunk) => (hunk.slice = Slice.empty));
    } else {
      const from = Math.min(change.a, ...clash.map((own) => own.a));
      const copy = copyAfter(base, their, all, from, Math.max(change.b, ...clash.map((own) => own.b)));
      put = [{ ...copy, a: copy.b }];
      changes = changes.filter((x) => x === change || x.b <= copy.a || x.a >= copy.b);
    }
    changes.splice(changes.indexOf(change), 1, ...put);
    changes.sort((x, y) => x.a - y.a);
    k = -1;
  }

  // From the end, so that the positions before stay right.
  for (let { a, b, c, d, slice: ready } of changes.reverse()) {
    let [i, j] = [move(typed, a, true), a === b ? move(typed, a, true) : move(typed, b, false)];
    // A block that goes, with my new one below: the same text goes one token later, and Undo can then take
    // back my Enter.
    if (c === d && mine.list[i]?.open && mine.list[j]?.open && typed.some((own) => own.a === b && own.b === b)) {
      [i, j] = [i + 1, j + 1];
    }
    let [from, to] = [mine.at(i), mine.at(j)];
    let slice = ready ?? theirs.slice(their.at(c), their.at(d));
    const $from = tr.doc.resolve(from);
    // Where I deleted or joined, Undo would put my text back on the wrong side of an insert. One that
    // takes the place of the next character stays.
    const gone = typed.some((own) => own.b === a && own.c === own.d && own.a < own.b);
    if (from === to && gone && slice.content.firstChild?.isText && $from.parentOffset < $from.parent.content.size) {
      to = from + 1;
      slice = new Slice(slice.content.append(tr.doc.slice(from, to).content), 0, 0);
    }
    // Words that theirs had apart stay apart, also where I removed what parted them.
    const [first, last] = [slice.content.firstChild, slice.content.lastChild];
    if (from <= to && first?.isText && last?.isText) {
      const glued = (x: string, y: string, parted?: Token) =>
        /[\p{L}\p{N}]$/u.test(x) && /^[\p{L}\p{N}]/u.test(y) && !/^[\p{L}\p{N}]/u.test(parted?.key ?? "");
      const space = (mark: boolean) => (mark ? Fragment.from(theirs.type.schema.text(" ")) : Fragment.empty);
      const before = glued(tr.doc.textBetween(Math.max(0, from - 1), from), first.text!, their.list[c - 1]);
      const after = glued(last.text!, tr.doc.textBetween(to, Math.min(to + 1, tr.doc.content.size)), their.list[d]);
      slice = new Slice(space(before).append(slice.content).append(space(after)), 0, 0);
    }
    tr.replace(Math.min(from, to), to, slice);
  }

  // A tick or a heading's level, on a node that I left as it was.
  for (const [i, j] of kept) {
    const [was, now] = [base.list[i].open, their.list[j].open];
    if (!was || !now || was.sameMarkup(now)) continue;
    const k = move(typed, i, true);
    if (mine.list[k]?.open?.sameMarkup(was)) tr.setNodeMarkup(tr.mapping.map(mine.at(k)), undefined, now.attrs);
  }
}
