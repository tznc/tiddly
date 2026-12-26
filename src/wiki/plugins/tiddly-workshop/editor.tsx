import { acceptCompletion, autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";

const setErrorLine = StateEffect.define<number | null>();

/** Marks the line of the current error. An edit keeps the mark until the next check. */
const errorLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (marks, transaction) => {
    let next = marks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setErrorLine)) continue;
      const { doc } = transaction.state;
      const line = effect.value;
      next =
        line === null || line < 1 || line > doc.lines
          ? Decoration.none
          : Decoration.set([Decoration.line({ class: "tiddly-workshop-error-line" }).range(doc.line(line).from)]);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.tagName], color: "var(--primary)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--success)" },
  { tag: [tags.comment, tags.angleBracket], color: "var(--muted-foreground)" },
  { tag: tags.comment, fontStyle: "italic" },
  { tag: [tags.definition(tags.variableName), tags.function(tags.variableName)], fontWeight: "600" },
]);

const look = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "var(--background)", color: "var(--foreground)" },
  "&.cm-focused": { outline: "2px solid var(--ring)", outlineOffset: "-2px" },
  ".cm-scroller": { fontFamily: "var(--font-mono, monospace)", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "var(--background)", color: "var(--muted-foreground)", border: "none" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--muted) 50%, transparent)" },
  ".cm-cursor": { borderLeftColor: "var(--foreground)" },
  "& .cm-panels, & .cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    borderColor: "var(--border)",
  },
  "& .cm-tooltip-autocomplete ul li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  "& .cm-textfield, & .cm-button": {
    background: "var(--background)",
    color: "var(--foreground)",
    border: "1px solid var(--input)",
    borderRadius: "6px",
  },
  "& .cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--primary) 20%, transparent)" },
  "& .cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--primary) 45%, transparent)" },
  ".tiddly-workshop-error-line": {
    backgroundColor: "color-mix(in srgb, var(--destructive) 15%, transparent)",
    boxShadow: "inset 3px 0 var(--destructive)",
  },
});

/**
 * The JSX editor. It owns the text: `initial` is read when it mounts, so give it a `key` to
 * open another plugin. Tab takes an open suggestion, else indents; Escape and then Tab leaves the editor.
 */
export const CodeEditor = ({
  initial,
  line,
  onChange,
}: {
  initial: string;
  /** Line to mark as wrong. */
  line: number | null;
  onChange: (source: string) => void;
}) => {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const text = useRef(initial);

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text.current,
        extensions: [
          lineNumbers(),
          history(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          javascript({ jsx: true, typescript: true }),
          syntaxHighlighting(highlight),
          errorLine,
          look,
          EditorView.lineWrapping,
          search({ top: true }),
          autocompletion(),
          keymap.of([
            ...completionKeymap,
            ...searchKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            { key: "Tab", run: acceptCompletion },
            indentWithTab,
          ]),
          EditorView.contentAttributes.of({ "aria-label": "Plugin code" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) change.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    // An error message below takes height from the editor and can cover the line being typed.
    const resized = new ResizeObserver(() => {
      if (editor.hasFocus) editor.dispatch({ effects: EditorView.scrollIntoView(editor.state.selection.main.head) });
    });
    resized.observe(host.current);
    return () => {
      resized.disconnect();
      editor.destroy();
    };
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: setErrorLine.of(line) });
  }, [line]);

  return <div ref={host} className="min-h-0 flex-1 overflow-hidden" />;
};
