import { commands, Extension, getNodeType, type RawCommands } from "@tiptap/core";
import { Fragment, type Node, type NodeRange } from "@tiptap/pm/model";
import { liftListItem } from "@tiptap/pm/schema-list";
import { EditorState, Plugin, PluginKey, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { canJoin, type Transform } from "@tiptap/pm/transform";

// Tiptap moves list items only between lists of one item type, and a task list has its own (`taskItem`).
const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const ITEMS = new Set(["listItem", "taskItem"]);
const isList = (node: Node | null | undefined): boolean => !!node && LISTS.has(node.type.name);
const children = (node: Node): readonly Node[] => node.content.content;

/** Joins the two lists that meet at `pos`, if they are of one type. */
function joinAt(tr: Transform, pos: number): void {
  const { nodeBefore, nodeAfter } = tr.doc.resolve(pos);
  if (isList(nodeBefore) && nodeBefore!.type === nodeAfter?.type && canJoin(tr.doc, pos)) tr.join(pos);
}

/** The list around the selection, or else every list it covers. Nothing when it covers anything else. */
function selectedLists({ $from, $to }: Selection): { node: Node; pos: number }[] {
  const range = $from.blockRange($to);
  if (!range) return [];
  // Lists that the selection covers whole, such as two sibling lists in one item, come before the one around them.
  const lists: { node: Node; pos: number }[] = [];
  let onlyLists = true;
  let pos = range.start;
  for (let index = range.startIndex; index < range.endIndex; index++) {
    const node = range.parent.child(index);
    // The editor keeps an empty line after a last list, and Select All takes it too.
    const emptyEnd = index === range.parent.childCount - 1 && node.isTextblock && !node.content.size;
    if (isList(node)) lists.push({ node, pos });
    else if (!emptyEnd) onlyLists = false;
    pos += node.nodeSize;
  }
  if (onlyLists && lists.length) return lists;
  for (let depth = range.depth; depth > 0; depth--) {
    if (!isList($from.node(depth))) continue;
    // A list further out than the item's own text is not the one to change: there is a quote in between.
    return range.depth - depth <= 1 ? [{ node: $from.node(depth), pos: $from.before(depth) }] : [];
  }
  return [];
}

const toggleList: RawCommands["toggleList"] = (listTypeOrName, itemTypeOrName, keepMarks, attributes) => (props) => {
  const { state, tr, dispatch } = props;
  const listType = getNodeType(listTypeOrName, state.schema);
  const itemType = getNodeType(itemTypeOrName, state.schema);
  const lists = selectedLists(tr.selection);
  const others = lists.filter(({ node }) => node.type !== listType);
  // Switching an item off inside an item of another type would leave its text in that item, and a note with text
  // below a nested list reopens in another order. So it first leaves every outer list, as with Shift+Tab.
  let range = itemRange(tr.selection);
  if (dispatch && !others.length && range && range.parent === lists[0]?.node && inOtherItem(range)) {
    for (; inItem(range!); range = itemRange(tr.selection)) liftOutOfItem(tr, range!);
    // ProseMirror's lift misreads positions in a transaction that already has steps, so it gets its own.
    const alone = EditorState.create({ doc: tr.doc, selection: tr.selection });
    const [end, done] = [range!.$from.after(range!.depth), tr.steps.length];
    liftListItem(itemType)(alone, ({ steps }) => steps.forEach((step) => tr.step(step)));
    // What was under the item now meets what followed it. Markdown reads two lists of one type there as one.
    joinAt(tr, tr.mapping.slice(done).map(end));
    return true;
  }
  // Between bullet and numbered in one list, and to switch a list off, Tiptap's own command does the job.
  const tiptaps = !others.length || (lists.length === 1 && lists[0].node.firstChild!.type === itemType);
  if (tiptaps) {
    // Select All stops Tiptap from switching the list off, because of the empty line the editor keeps after it.
    if (dispatch && !others.length && lists.length === 1 && tr.selection.$from.depth === 0) {
      const { node, pos } = lists[0];
      const inside = TextSelection.between(tr.doc.resolve(pos + 1), tr.doc.resolve(pos + node.nodeSize - 1));
      return props.chain().setTextSelection(inside).toggleList(listTypeOrName, itemTypeOrName, keepMarks).run();
    }
    return commands.toggleList(listTypeOrName, itemTypeOrName, keepMarks, attributes)(props);
  }
  if (!dispatch) return true;
  const selection = tr.selection.getBookmark();
  for (const { node, pos } of others) {
    const items = children(node).map((item) => itemType.create(null, item.content));
    tr.replaceWith(pos, pos + node.nodeSize, listType.create(node.attrs, items));
  }
  // Every node keeps its size, so the selection keeps its positions. The joins below move it with its text.
  tr.setSelection(selection.resolve(tr.doc));
  // From the end, so that a join does not move the positions still to come.
  for (const { node, pos } of [...lists].reverse()) {
    joinAt(tr, pos + node.nodeSize);
    joinAt(tr, pos);
  }
  return true;
};

// The items the selection covers, as a range of the innermost list that holds them all.
const itemRange = ({ $from, $to }: Selection): NodeRange | null => $from.blockRange($to, isList);

// Whether the list of these items sits in an item, and whether that item is of another type than they are.
const inItem = ({ $from, depth }: NodeRange) => ITEMS.has($from.node(depth - 1).type.name);
const inOtherItem = (range: NodeRange) =>
  inItem(range) && range.$from.node(range.depth - 1).type !== range.parent.firstChild!.type;

/** Selects the same text again, after its items moved by `delta`. */
function reselect(tr: Transaction, { anchor, head }: Selection, delta: number): void {
  tr.setSelection(TextSelection.create(tr.doc, anchor + delta, head + delta));
}

/** Moves the first items of a list into the last item of the list of another type above it. */
function sinkIntoListAbove(tr: Transaction, range: NodeRange): boolean {
  const list = range.parent;
  const index = range.$from.index(range.depth - 1);
  const above = index > 0 ? range.$from.node(range.depth - 1).child(index - 1) : null;
  if (!isList(above) || above!.type === list.type) return false;

  const listStart = range.$from.before(range.depth);
  const moved = list.content.cut(0, range.end - range.start);
  const joins = above!.lastChild!.lastChild!.type === list.type;
  // Inside the last item above, or inside the list of this type that already ends it.
  const at = listStart - (joins ? 3 : 2);
  const selection = tr.selection;
  if (range.endIndex === list.childCount) tr.delete(listStart, listStart + list.nodeSize);
  else tr.delete(range.start, range.end);
  // Markdown reads a numbered list inside an item only when it starts at 1.
  const attrs = list.attrs.start === undefined ? list.attrs : { ...list.attrs, start: 1 };
  tr.insert(at, joins ? moved : list.type.create(attrs, moved));
  reselect(tr, selection, at + (joins ? 0 : 1) - range.start);
  if (range.endIndex === list.childCount) joinAt(tr, listStart + moved.size + (joins ? 0 : 2));
  return true;
}

/** `first` then `second`, as one list where two of a type meet. */
function append(first: readonly Node[], second: readonly Node[]): readonly Node[] {
  const last = first.at(-1);
  const next = second[0];
  if (!isList(last) || last!.type !== next?.type) return [...first, ...second];
  return [...first.slice(0, -1), last!.copy(last!.content.append(next.content)), ...second.slice(1)];
}

/** Moves items out of a list that sits in an item. They stay a list of their own type. */
function liftOutOfItem(tr: Transaction, range: NodeRange): void {
  const { $from, depth, startIndex, endIndex } = range;
  const list = range.parent;
  const item = $from.node(depth - 1);
  const outer = $from.node(depth - 2);
  const at = $from.index(depth - 1);
  const itemIndex = $from.index(depth - 2);
  const listOf = (from: number, to: number): readonly Node[] =>
    from < to ? [list.copy(Fragment.from(children(list).slice(from, to)))] : [];

  // What followed the moved items becomes the children of the last one, so that the text keeps its order.
  const lifted = children(list).slice(startIndex, endIndex);
  const last = lifted[lifted.length - 1];
  const after = append(listOf(endIndex, list.childCount), children(item).slice(at + 1));
  lifted[lifted.length - 1] = last.copy(Fragment.from(append(children(last), after)));

  const parent = item.copy(Fragment.from([...children(item).slice(0, at), ...listOf(0, startIndex)]));
  const head = outer.copy(Fragment.from([...children(outer).slice(0, itemIndex), parent]));
  const rest = children(outer).slice(itemIndex + 1);
  const blocks = [head, list.type.create(list.attrs, lifted)];
  if (rest.length) {
    // A numbered list carries on from where it was split.
    const { start } = outer.attrs;
    const attrs = start === undefined ? outer.attrs : { ...outer.attrs, start: start + itemIndex + 1 };
    blocks.push(outer.type.create(attrs, rest));
  }

  const outerStart = $from.before(depth - 2);
  const movedStart = outerStart + head.nodeSize;
  const selection = tr.selection;
  tr.replaceWith(outerStart, outerStart + outer.nodeSize, blocks);
  reselect(tr, selection, movedStart + 1 - range.start);
  if (!rest.length) joinAt(tr, movedStart + blocks[1].nodeSize);
}

/** Nodes never change, so a subtree once found to hold no such block needs no second look. */
const inOrder = new WeakSet<Node>();

/** The first block of a list item that follows a nested list in it. A list in a table cell is saved as HTML. */
function textBelowList(node: Node, start = 0): { pos: number; above: Node } | null {
  if (node.isTextblock || node.type.name === "table" || inOrder.has(node)) return null;
  const blocks = children(node);
  let pos = start;
  for (let index = 1; ITEMS.has(node.type.name) && index < blocks.length; index++) {
    pos += blocks[index - 1].nodeSize;
    if (!isList(blocks[index]) && isList(blocks[index - 1])) return { pos, above: blocks[index - 1] };
  }
  let at = start;
  for (const block of blocks) {
    const found = textBelowList(block, at + 1);
    if (found) return found;
    at += block.nodeSize;
  }
  inOrder.add(node);
  return null;
}

/**
 * Wikitext cannot hold text of an item after its nested list: a save writes it above the list. An edit that puts
 * text there, such as Delete at the end of the line above, moves it into the item of the last line above.
 */
function keepTextInOrder({ tr }: EditorState): Transaction {
  for (let found = textBelowList(tr.doc); found; found = textBelowList(tr.doc)) {
    const { pos, above } = found;
    const block = tr.doc.nodeAt(pos)!;
    // The end of the deepest last item: the list and each item close with one token.
    let end = pos - 2;
    let last = above.lastChild!;
    for (; isList(last.lastChild); last = last.lastChild!.lastChild!) end -= 2;
    // The text takes the place of an empty line.
    const gap = last.childCount === 1 && !last.firstChild!.content.size ? last.firstChild!.nodeSize : 0;
    const { anchor, head } = tr.selection;
    const moved = (at: number) => (at > pos && at < pos + block.nodeSize ? end - gap + at - pos : null);
    const [from, to] = [moved(anchor), moved(head)];
    tr.delete(pos, pos + block.nodeSize).replaceWith(end - gap, end, block);
    if (from !== null && to !== null) tr.setSelection(TextSelection.create(tr.doc, from, to));
    // The lists that were around the text now meet.
    joinAt(tr, pos + block.nodeSize - gap);
  }
  return tr;
}

/**
 * Delete at the end of the line above an item that follows a nested list. The item moves into that list, and its own
 * lists stay at their level. Tiptap deletes twice here, and `keepTextInOrder` in between would join two words.
 */
function deleteBelowList({ tr, selection: { $from, empty } }: EditorState): Transaction | null {
  if (!empty || !$from.parent.isTextblock || $from.parentOffset < $from.parent.content.size) return null;
  const next = Selection.findFrom(tr.doc.resolve($from.after()), 1, true)?.$from;
  const depth = next ? next.depth - 1 : 0;
  if (!next || depth < 2 || next.index(depth) || !ITEMS.has(next.node(depth).type.name)) return null;
  const index = next.index(depth - 1);
  const list = index ? next.node(depth - 1).child(index - 1).lastChild : null;
  if (!isList(list)) return null;

  const item = next.node(depth);
  const start = next.before(depth);
  // The end of the nested list: it and the item around it each close with one token.
  const end = start - 2;
  const type = list!.firstChild!.type;
  const blocks = children(item);
  const split = blocks.findIndex(isList);
  const own = Fragment.from(blocks.slice(0, split < 0 ? blocks.length : split));
  const moved = type.create(type === item.type ? item.attrs : null, own);
  tr.delete(start, start + item.nodeSize).insert(end, moved);
  if (split >= 0) {
    // After the list that now holds the item, so that these keep their level.
    const at = start - 1 + moved.nodeSize;
    tr.insert(at, Fragment.from(blocks.slice(split)));
    joinAt(tr, at);
  }
  // An empty line in that list makes way for the item.
  const line = $from.node($from.depth - 1);
  if (!$from.parent.content.size && line.childCount === 1 && $from.node($from.depth - 2) === list) {
    const from = $from.before($from.depth - 1);
    tr.delete(from, from + line.nodeSize).setSelection(TextSelection.create(tr.doc, end - line.nodeSize + 2));
  }
  return tr;
}

/** For wikitext notes. Markdown holds such text where it is. */
export const TextOrder = Extension.create({
  name: "textOrder",
  addKeyboardShortcuts() {
    const remove = () => {
      const tr = deleteBelowList(this.editor.state);
      if (tr) this.editor.view.dispatch(tr.scrollIntoView());
      return !!tr;
    };
    return { Delete: remove, "Mod-Delete": remove };
  },
  addProseMirrorPlugins: () => [
    new Plugin({
      key: new PluginKey("textOrder"),
      appendTransaction: (transactions, _before, state) => {
        if (!transactions.some((transaction) => transaction.docChanged)) return null;
        const tr = keepTextInOrder(state);
        return tr.docChanged ? tr : null;
      },
    }),
  ],
});

/**
 * Markdown writes a bullet list then a task list as one `-` list, which tiptap-markdown reads as all tasks, with
 * an empty one above the bullets. This splits it where the kind of item changes.
 */
function splitMixedLists(element: HTMLElement): void {
  const isTask = (item: Element) => item.classList.contains("task-list-item");
  for (const list of element.querySelectorAll("ul.contains-task-list")) {
    const items = [...list.children];
    if (items.every(isTask)) continue;
    // The blank line between the two made the list loose. An item with two paragraphs has to stay so.
    const tight = !items.some((item) => item.querySelectorAll(":scope > p").length > 1);
    let part = list;
    items.forEach((item, index) => {
      if (!index || isTask(item) !== isTask(items[index - 1])) {
        part = list.cloneNode(false) as Element;
        if (!isTask(item)) ["class", "data-type"].forEach((name) => part.removeAttribute(name));
        if (tight) part.setAttribute("data-tight", "true");
        list.before(part);
      }
      part.append(item);
    });
    list.remove();
  }
}

/**
 * Tab, Shift+Tab and the list buttons across bullet, numbered and task lists. Goes after the list extensions in
 * `extensions`, so that it gets a key before them, and before `TitleKey`, so that it gets one after it.
 */
export const ListNesting = Extension.create({
  name: "listNesting",
  addCommands: () => ({ toggleList }),
  addStorage: () => ({ markdown: { parse: { updateDOM: splitMixedLists } } }),
  addKeyboardShortcuts() {
    /** Whether items of both kinds hold the cursor: then Tiptap's other binding would move an outer item. */
    const mixed = () => {
      const { $from } = this.editor.state.selection;
      const items = Array.from({ length: $from.depth }, (_, depth) => $from.node(depth).type.name);
      return new Set(items.filter((name) => ITEMS.has(name))).size > 1;
    };
    /** The name of the innermost list item, code block or table cell around the cursor. */
    const around = () => {
      const { $from } = this.editor.state.selection;
      const names = Array.from({ length: $from.depth }, (_, depth) => $from.node(depth + 1).type.name);
      const isCell = (name: string) => name === "tableCell" || name === "tableHeader";
      const found = [...names].reverse().find((name) => ITEMS.has(name) || name === "codeBlock" || isCell(name));
      return { found, inCell: names.some(isCell) };
    };
    return {
      // In a table, Tab moves between cells, unless a list item or code block in the cell holds the cursor. There it
      // acts as outside a table, and never leaves the cell.
      Tab: () => {
        const { found, inCell } = around();
        if (inCell && found === "codeBlock") return true;
        if (inCell && !ITEMS.has(found!)) return false;
        const { state, view } = this.editor;
        const range = itemRange(state.selection);
        if (!range || state.selection.$from.parent.type.spec.code) return false;
        if (range.startIndex > 0) {
          return this.editor.commands.sinkListItem(range.parent.firstChild!.type) || mixed() || inCell;
        }
        const tr = state.tr;
        if (!sinkIntoListAbove(tr, range)) return mixed() || inCell;
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      "Shift-Tab": () => {
        const { found, inCell } = around();
        if (inCell && found === "codeBlock") return true;
        if (inCell && !ITEMS.has(found!)) return false;
        const { state, view } = this.editor;
        const range = itemRange(state.selection);
        if (!range) return false;
        // In a cell, a list that is not nested stays as it is.
        if (inCell && !inItem(range)) return true;
        if (!inOtherItem(range)) return this.editor.commands.liftListItem(range.parent.firstChild!.type) || mixed();
        const tr = state.tr;
        liftOutOfItem(tr, range);
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },
});
