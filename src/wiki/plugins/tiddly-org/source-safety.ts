/**
 * The parts of the Org source editor that keep it from changing what the user did not: the file's
 * line endings, TiddlyWiki's save key, and text hidden in a folded heading.
 */
import { defaultKeymap, historyKeymap } from "@codemirror/commands";
import { foldedRanges, unfoldEffect } from "@codemirror/language";
import { EditorState, type Extension, type StateEffect } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

/** CRLF only if every newline is one. Else LF, which leaves any `\r` in its line as it is. */
export const lineSeparatorOf = (text: string): string => (/\r\n/.test(text) && !/(?<!\r)\n/.test(text) ? "\r\n" : "\n");

/** A deletion that would change folded text unfolds it instead. Cut is not stopped: the text is on the clipboard. */
const keepFolded = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent("delete") || tr.isUserEvent("delete.cut")) return tr;
  const doc = tr.startState.doc;
  const unfold: StateEffect<unknown>[] = [];
  foldedRanges(tr.startState).between(0, doc.length, (from, to) => {
    let hit = false;
    tr.changes.iterChangedRanges((a, b) => {
      // At `to`, removing the line break joins the next line onto the hidden one.
      if ((a < to && b > from) || (a === to && b > to && doc.lineAt(a).to === a)) hit = true;
    });
    if (hit) unfold.push(unfoldEffect.of({ from, to }));
  });
  return unfold.length ? { effects: unfold } : tr;
});

export const sourceExtensions = (text: string): Extension => [
  EditorState.lineSeparator.of(lineSeparatorOf(text)),
  EditorView.clipboardInputFilter.of((input, state) => input.replace(/\r\n?|\n/g, state.lineBreak)),
  keepFolded,
  // Mod-Enter saves the note in TiddlyWiki; CodeMirror would first insert a blank line.
  keymap.of([...defaultKeymap.filter((binding) => binding.key !== "Mod-Enter"), ...historyKeymap]),
];
