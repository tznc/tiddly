// Completion in the text of a note, outside its source blocks: `[[` and `{{` for notes, `<<` for macros.
import { Extension } from "@tiptap/core";
import { type EditorState, Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { complete } from "./completion";
import type { Completion, Names } from "./completion-core";
import { createMenu } from "./completion-menu";

// Not `{{{`, a filter.
const OPEN_RE = /(?:<<[^<>\n]*|(?<!\{)\{\{[^{}\n]*|\[\[[^[\]\n]*)$/;

/** What can be typed at the cursor, with its place in the document. */
const completionsAt = ({ doc, selection, storedMarks }: EditorState, markdown: boolean, names: () => Names) => {
  const { $from, empty, from } = selection;
  const marks = storedMarks ?? $from.marks();
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code || marks.some(({ type }) => type.spec.code)) {
    return null;
  }
  const before = doc.textBetween($from.start(), from, "\n", "\n");
  const source = OPEN_RE.exec(before)?.[0];
  // Markdown has no macro calls: it saves `<<` as text. After an odd "`", code is still being typed.
  if (!source || (markdown && source.startsWith("<<")) || before.split("`").length % 2 === 0) return null;
  const close = { "[[": "]]", "{{": "}}", "<<": ">>" }[source.slice(0, 2)]!;
  const rest = doc.textBetween(from, $from.end(), "\n", "\n");
  // Brackets right after the cursor are typed anew, as the last one is what makes a link.
  const closed = rest.startsWith(close) && close !== ">>";
  const after = closed ? "" : rest.split(/\[\[|\{\{|<</, 1)[0];
  const all = names();
  // A title with one of these cannot stand in brackets.
  const titles = () => all.titles().filter((title) => !/[[\]{}|]/.test(title));
  const found = complete(source + after, source.length, { ...all, titles });
  if (!found) return null;
  return { options: found.options, from: from - source.length + found.from, to: from + (closed ? 2 : 0) };
};

/** Types the last character as a key does, so that `]]` makes its link. */
const typeText = (view: EditorView, from: number, to: number, { insert, caret }: Completion) => {
  const last = insert.slice(-1);
  view.dispatch(view.state.tr.insertText(insert.slice(0, -1), from, to));
  const at = from + insert.length - 1;
  const typed = () => view.state.tr.insertText(last, at);
  if (!view.someProp("handleTextInput", (handle) => handle(view, at, at, last, typed))) view.dispatch(typed());
  if (caret < insert.length) {
    const { tr, doc } = view.state;
    view.dispatch(tr.setSelection(TextSelection.create(doc, from + caret)));
  }
};

/** `readNames` runs each time the menu opens. */
export const createTextCompletion = (markdown: boolean, readNames: () => Names) =>
  Extension.create({
    name: "textCompletion",
    // Before the keys of lists and tables.
    priority: 1000,
    addProseMirrorPlugins() {
      let typed = false;
      let taking = false;
      let names: Names | undefined;
      let place = { from: 0, to: 0 };
      const menu = createMenu((option) => {
        const { view } = this.editor;
        taking = true;
        typeText(view, place.from, place.to, option);
        taking = false;
      });
      const update = (view: EditorView) => {
        const found = completionsAt(view.state, markdown, () => (names = menu.isOpen() && names ? names : readNames()));
        if (!found) return menu.close();
        place = found;
        menu.open(view.dom, found.options, () => view.coordsAtPos(view.state.selection.from));
      };
      return [
        new Plugin({
          props: {
            handleTextInput: (view) => {
              typed = !view.composing;
              return false;
            },
            handleKeyDown: (_view, event) => menu.onKey(event),
            handleDOMEvents: { blur: () => menu.close() },
          },
          view: () => ({
            update: (view, before) => {
              const changed = !view.state.doc.eq(before.doc);
              if (taking || (!changed && view.state.selection.eq(before.selection))) return;
              // Deleting text narrows an open menu, but opens none. Nor does a paste or Undo.
              if (changed && (typed || menu.isOpen())) update(view);
              else menu.close();
              typed = false;
            },
            destroy: () => menu.close(),
          }),
        }),
      ];
    },
  });
