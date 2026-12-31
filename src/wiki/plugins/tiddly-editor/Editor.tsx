import { useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { closeHistory, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { TableKit } from "@tiptap/extension-table";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";
import { Extension, Editor as TiptapEditor, type Extensions } from "@tiptap/core";
import { EditorState, NodeSelection, Plugin, Selection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Markdown } from "tiptap-markdown";
import {
  createElement as createIcon,
  type IconNode,
  Blocks,
  Braces,
  CodeXml,
  Database,
  FileInput,
  FileSymlink,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Link as LinkIcon,
  List,
  ListChecks,
  ListFilter,
  ListOrdered,
  ListTree,
  Minus,
  PenTool,
  Pilcrow,
  Puzzle,
  Quote,
  SquareCode,
  Table as TableIcon,
  TextQuote,
} from "lucide";

import { showNotice } from "../lib/notice";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { Toolbar } from "./Toolbar";
import { TableToolbar } from "./TableToolbar";
import { createTypedLinks } from "./typed-links";
import { openInsertedBlock } from "./wikitext/useBlockFocus";
import { LinkPopover, noteClickEvents } from "./link-popover";
import { wikitextExtensions } from "./wikitext/extensions";
import { shiftIndent } from "./wikitext/nodes/indent";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import { readsTheSame, showsSource, type ParseNode } from "./wikitext/roundTrip";
import { serializeDocToWikitext, parseWiki } from "./wikitext/serializeWikitext";
import type { WikiDocJSON, WikiNodeJSON } from "./wikitext/types";
import { NOTE_STYLES } from "../lib/text-styles";
import { isMarkdownTiddlerType } from "../shared-utils";
import { eraseUnwrittenNote, readUnwrittenNote, type UnwrittenNoteTw, writeUnwrittenNote } from "../unwritten-note";
import { createCitationChipsExtension } from "./citation-chips";
import { EmbedChips } from "./embed-chips";
import { createCitationExtension, keepCitations } from "./citation-picker";
import { menuRowClass } from "./menu-row";
import { SrsMarker } from "./srs-marker";
import { MarkdownImage, NoteLink } from "./editor-links";
import { ORG_SLASH_IDS } from "./org-commands";
import { orgParts } from "./org-gate";
import { createDrawingTiddler, type DrawingTw, embedContent, hideDrawingWhenUnavailable } from "./drawing";
import { askFor, InsertDialog, LinkKey } from "./insert-dialog";
import { NoteImage } from "./note-image";
import { ListNesting, TextOrder } from "./list-nesting";
import { mergeOutside, ownText } from "./merge-outside";
import { createMissingLinks } from "./missing-links";
import { EmbedBlock } from "./markdown-embed";
import { PluginWidget } from "./markdown-widget";
import { PasteMarkdown, readPasted, WIKITEXT_MARKS } from "./paste-markdown";
import { LosslessMarkdown, setSource } from "./markdown-serialize";
import { MarkdownSoftBreak } from "./soft-break-markdown";
import { CellLines, cellSlashItems, MarkdownHardBreak, MarkdownTable } from "./table-cells";
import { selectTitle } from "./title-editor";

declare const $tw: UnwrittenNoteTw & {
  syncer?: { syncadaptor?: { sendNow?(title: string): boolean } };
  wiki: {
    parseText(type: string, text: string, options?: { parseAsInline: boolean }): { tree: ParseNode[] };
    generateNewTitle(base: string): string;
  };
};

type Tiddler = {
  fields?: Record<string, unknown>;
};

interface EditorProps {
  tiddlerTitle: string;
  tiddler: Tiddler | undefined;
  /** The note as already read by `readRichNote`. */
  note?: RichNote;
  readonly?: boolean;
  /** Called with the text just before the editor saves it. */
  onSave?: (text: string) => void;
  /** Opens the note a link points to. */
  onOpenNote?: (title: string) => void;
}

const WIKI_BLOCK_SNIPPETS = [
  {
    title: "Custom Block",
    text: '<$macrocall $name="my-macro" />',
  },
  {
    title: "Data Block",
    text: '<$data $tiddler="" $filter="">\n\n</$data>',
  },
  {
    title: "List Block",
    text: '<$list filter="[tag[]]">\n\n</$list>',
  },
] as const;

export type SlashCommandId =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bullet"
  | "numbered"
  | "task"
  | "quote"
  | "code"
  | "divider"
  | "link"
  | "image"
  | "table"
  | "asset"
  | "drawing"
  | "custom"
  | "snippet:data"
  | "snippet:list"
  | "quoteblock"
  | "htmlBlock"
  | "widgetBlock"
  | "macroCallBlock"
  | "transcludeBlock"
  | "outlineBlock"
  | (typeof ORG_SLASH_IDS)[number];

type SlashItem = {
  id: SlashCommandId;
  title: string;
  icon: IconNode;
  run: (editor: TiptapEditor, range: { from: number; to: number }) => void;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyChain = Record<string, (...args: any[]) => AnyChain> & { run: () => boolean };

// Works around a known Tiptap/TypeScript limitation where chained commands stop resolving
// once an editor combines enough extensions (StarterKit + Table + Image here) to exceed TS's
// union-widening limit for `ChainedCommands`.
export function chain(editor: TiptapEditor): AnyChain {
  return editor.chain() as unknown as AnyChain;
}

function insertPlainBlock(editor: TiptapEditor, range: { from: number; to: number }, text: string): void {
  chain(editor).focus().deleteRange(range).insertContent(text).run();
}

function insertDrawingBlock(editor: TiptapEditor, range: { from: number; to: number }): void {
  const title = createDrawingTiddler($tw as unknown as DrawingTw);
  chain(editor).focus().deleteRange(range).insertContent(embedContent(editor, title)).run();
}

function insertTableBlock(editor: TiptapEditor, range: { from: number; to: number }): void {
  chain(editor).focus().deleteRange(range).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
}

export const SLASH_ITEMS: SlashItem[] = [
  {
    id: "paragraph",
    icon: Pilcrow,
    title: "Paragraph",
    run: (editor, range) => chain(editor).focus().deleteRange(range).setParagraph().run(),
  },
  {
    id: "heading1",
    icon: Heading1,
    title: "Heading 1",
    run: (editor, range) => chain(editor).focus().deleteRange(range).toggleHeading({ level: 1 }).run(),
  },
  {
    id: "heading2",
    icon: Heading2,
    title: "Heading 2",
    run: (editor, range) => chain(editor).focus().deleteRange(range).toggleHeading({ level: 2 }).run(),
  },
  {
    id: "heading3",
    icon: Heading3,
    title: "Heading 3",
    run: (editor, range) => chain(editor).focus().deleteRange(range).toggleHeading({ level: 3 }).run(),
  },
  {
    id: "bullet",
    icon: List,
    title: "Bullet List",
    run: (editor, range) => chain(editor).focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    id: "numbered",
    icon: ListOrdered,
    title: "Numbered List",
    run: (editor, range) => chain(editor).focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    id: "task",
    icon: ListChecks,
    title: "Task List",
    run: (editor, range) => chain(editor).focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    id: "quote",
    icon: Quote,
    title: "Quote",
    run: (editor, range) => chain(editor).focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    id: "code",
    icon: SquareCode,
    title: "Code Block",
    run: (editor, range) => chain(editor).focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    id: "divider",
    icon: Minus,
    title: "Divider",
    run: (editor, range) => chain(editor).focus().deleteRange(range).setHorizontalRule().run(),
  },
  { id: "link", icon: LinkIcon, title: "Link", run: askFor("link") },
  { id: "image", icon: ImageIcon, title: "Image", run: askFor("image") },
  { id: "table", icon: TableIcon, title: "Table", run: insertTableBlock },
  { id: "asset", icon: FileSymlink, title: "Asset / Tiddler Embed", run: askFor("embed") },
  { id: "drawing", icon: PenTool, title: "Drawing", run: insertDrawingBlock },
  {
    id: "custom",
    icon: Blocks,
    title: WIKI_BLOCK_SNIPPETS[0].title,
    run: (editor, range) => insertPlainBlock(editor, range, WIKI_BLOCK_SNIPPETS[0].text),
  },
  {
    id: "snippet:data",
    icon: Database,
    title: WIKI_BLOCK_SNIPPETS[1].title,
    run: (editor, range) => insertPlainBlock(editor, range, WIKI_BLOCK_SNIPPETS[1].text),
  },
  {
    id: "snippet:list",
    icon: ListFilter,
    title: WIKI_BLOCK_SNIPPETS[2].title,
    run: (editor, range) => insertPlainBlock(editor, range, WIKI_BLOCK_SNIPPETS[2].text),
  },
];

/** Inserts a block that is edited in fields, and puts the cursor in its first field. */
function insertFieldBlock(editor: TiptapEditor, range: { from: number; to: number }, content: JSONContent): void {
  chain(editor).focus().deleteRange(range).insertContent(content).run();
  openInsertedBlock(editor, content.type!, range.from - 1);
}

const OUTLINE_ITEM: SlashItem = {
  id: "outlineBlock",
  icon: ListTree,
  title: "Outline",
  run: (editor, range) => {
    (editor.storage as unknown as { outlineBlock: { focusNext: boolean } }).outlineBlock.focusNext = true;
    chain(editor).focus().deleteRange(range).insertContent({ type: "outlineBlock" }).run();
    // With nothing after it, the insert selects the block, and the next key would replace it.
    const { selection, doc, tr } = editor.state;
    const after = selection instanceof NodeSelection && Selection.findFrom(doc.resolve(selection.to), 1, true);
    if (after) editor.view.dispatch(tr.setSelection(after));
  },
};

// The wikitext pipeline has real structured node types for constructs the Markdown
// pipeline only ever inserted as literal text snippets, so it gets its own slash menu
// built on top of the shared paragraph/heading/list/table/link/image commands.
export const WIKITEXT_SLASH_ITEMS: SlashItem[] = [
  ...SLASH_ITEMS.filter((item) => !["custom", "snippet:data", "snippet:list"].includes(item.id)).flatMap((item) =>
    item.id === "task" ? [item, OUTLINE_ITEM] : [item],
  ),
  {
    id: "quoteblock",
    icon: TextQuote,
    title: "Quoteblock",
    run: (editor, range) =>
      chain(editor)
        .focus()
        .deleteRange(range)
        .insertContent({ type: "quoteblock", content: [{ type: "paragraph" }] })
        .run(),
  },
  {
    id: "htmlBlock",
    icon: CodeXml,
    title: "HTML Block",
    run: (editor, range) =>
      insertFieldBlock(editor, range, { type: "htmlBlock", attrs: { source: "<div>\n\n</div>" } }),
  },
  {
    id: "widgetBlock",
    icon: Puzzle,
    title: "Widget Block",
    run: (editor, range) =>
      insertFieldBlock(editor, range, {
        type: "widgetBlock",
        attrs: { tag: "list", attrsSource: 'filter="[tag[]]"' },
        content: [{ type: "paragraph" }],
      }),
  },
  {
    id: "macroCallBlock",
    icon: Braces,
    title: "Macro Call",
    run: (editor, range) =>
      insertFieldBlock(editor, range, { type: "macroCallBlock", attrs: { name: "", argsSource: "" } }),
  },
  {
    id: "transcludeBlock",
    icon: FileInput,
    title: "Transclusion",
    run: (editor, range) =>
      insertFieldBlock(editor, range, { type: "transcludeBlock", attrs: { title: "", template: null } }),
  },
];

export function filterSlashItems(query: string, items: SlashItem[] = SLASH_ITEMS): SlashItem[] {
  const lowered = query.trim().toLowerCase();
  if (!lowered) return items;
  return items.filter((item) => item.title.toLowerCase().includes(lowered));
}

export function nextSlashIndex(current: number, key: string, size: number): number {
  if (size <= 0) return 0;
  if (key === "ArrowDown") return (current + 1) % size;
  if (key === "ArrowUp") return (current + size - 1) % size;
  return current;
}

// Checks the state Suggestion is building, not `editor.state`: that is still the state from
// before the keystroke, so the menu closed as soon as a query was typed after the slash.
export function canOpenSlashCommand(state: TiptapEditor["state"], range: { from: number }): boolean {
  const $from = state.doc.resolve(range.from);
  if ($from.parent.type.name !== "paragraph") return false;
  return $from.parent.textBetween(0, $from.parentOffset, "", "").trim() === "" && range.from > 0;
}

export function isReadonlyEditor(fields: Record<string, unknown> | undefined): boolean {
  return String(fields?.["editor.readonly"] ?? "").toLowerCase() === "yes";
}

export function serializeEditorContent(editor: TiptapEditor): string {
  return (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
}

// Tiddlers already typed text/x-markdown keep the legacy Markdown pipeline untouched
// (including retyping on save, matching prior behavior); anything else (real wikitext,
// or untyped — TW's own default) goes through the wikitext block pipeline and keeps
// whatever type it already had instead of being silently converted.
const isMarkdownTiddler = isMarkdownTiddlerType;

/** `opened` holds the fields of a note that did not exist when the editor opened. */
function saveText(title: string, text: string, markdown: boolean, opened?: Record<string, unknown>): void {
  const existing = $tw.wiki.getTiddler(title);
  if (!existing) return writeUnwrittenNote($tw, title, text);
  if (opened && eraseUnwrittenNote($tw, opened, text)) return;
  const fields = markdown ? { text, type: "text/x-markdown" } : { text };
  $tw.wiki.addTiddler(new $tw.Tiddler(existing, fields));
}

/** The pause in typing after which the note is written, and the longest a typed key waits to be written. */
const SAVE_DELAY_MS = 1000;
const SAVE_MAX_WAIT_MS = 2000;

/**
 * `take` holds the text back no longer, and returns it. The maximum wait still counts from the oldest key in it,
 * until it is saved, or `settle` finds nothing left to save. A `save` that returns "later" keeps it.
 */
function createDebouncedSaver(save: (text: string) => void | "later") {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingText = "";
  let since = 0;
  const take = (): string | undefined => {
    if (!timer) return undefined;
    clearTimeout(timer);
    timer = null;
    return pendingText;
  };
  const flush = () => {
    const text = take();
    if (text === undefined) return;
    const from = since;
    since = 0;
    if (save(text) !== "later") return;
    since = from;
    pendingText = text;
    timer = setTimeout(flush, SAVE_DELAY_MS);
  };
  return {
    flush,
    take,
    settle() {
      if (!timer) since = 0;
    },
    schedule(text: string) {
      pendingText = text;
      if (timer) clearTimeout(timer);
      since ||= Date.now();
      // Not at once: a text that a merge holds back would be written before the merge ends.
      timer = setTimeout(flush, Math.max(50, Math.min(SAVE_DELAY_MS, since + SAVE_MAX_WAIT_MS - Date.now())));
    },
  };
}

/**
 * Shift+Tab outdents a nested list item. An item that is not nested stays in its list, and the title takes the cursor.
 * Goes before the menus in `extensions`: the last one gets a key first.
 */
const TitleKey = Extension.create({
  name: "titleKey",
  addKeyboardShortcuts() {
    return {
      "Shift-Tab": () => {
        const { $from } = this.editor.state.selection;
        const parents = Array.from({ length: $from.depth }, (_, depth) => $from.node(depth).type.name);
        const items = parents.filter((name) => name === "listItem" || name === "taskItem");
        // A selection that goes on into an indented block outdents that block first.
        const cell = this.editor.isActive("table");
        return !cell && items.length === 1 && (shiftIndent(this.editor, -1) || selectTitle(this.editor.view.dom));
      },
    };
  },
});

/**
 * A Tab that nothing else uses stays in the editor, or the browser moves the focus out of the note.
 * The lowest priority gets the key last. A read-only editor gets no keys, so it does not trap the focus.
 * A control inside the editor, such as a task checkbox, keeps the browser's Tab.
 */
const KeepTab = Extension.create({
  name: "keepTab",
  priority: 1,
  addKeyboardShortcuts() {
    return { Tab: () => this.editor.view.hasFocus() };
  },
  // A node view hides the keys of its text areas from ProseMirror, so the editor's element listens for them.
  addProseMirrorPlugins() {
    return [
      new Plugin({
        view: (view) => {
          const keep = (event: KeyboardEvent) => {
            const { key, shiftKey, ctrlKey, altKey, metaKey, target } = event;
            if (key !== "Tab" || shiftKey || ctrlKey || altKey || metaKey || !view.editable) return;
            if (target instanceof HTMLTextAreaElement && !target.readOnly) event.preventDefault();
            // From the last field of a block, such as a widget's attributes, the browser would leave the note.
            const last = [...view.dom.querySelectorAll("input, textarea, select, button:enabled")].at(-1);
            const field = "input:not([type=checkbox]), [data-block=babelCodeBlock] button";
            if (target === last && last?.matches(field)) event.preventDefault();
          };
          view.dom.addEventListener("keydown", keep);
          return { destroy: () => view.dom.removeEventListener("keydown", keep) };
        },
      }),
    ];
  },
});

export function createSlashExtension(items: SlashItem[] = SLASH_ITEMS) {
  const matches = (query: string) =>
    filterSlashItems(query, hideDrawingWhenUnavailable(items, $tw as unknown as DrawingTw));
  return Extension.create({
    name: "slashCommands",
    addProseMirrorPlugins() {
      return [
        Suggestion({
          editor: this.editor,
          char: "/",
          allowSpaces: true,
          // Command names have spaces. After a space, "/ b" or a name that matches nothing is just text.
          allow: ({ state, range }) => {
            const query = state.doc.textBetween(range.from + 1, range.to);
            const isName = !/\s/.test(query) || (!/^\s/.test(query) && matches(query).length > 0);
            return canOpenSlashCommand(state, range) && isName;
          },
          items: ({ editor, query }) => cellSlashItems(editor, matches(query)),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: () => {
            let root: HTMLDivElement | null = null;
            let selectedIndex = 0;
            let propsRef: SuggestionProps<SlashItem, SlashItem> | null = null;

            const setPosition = () => {
              if (!root || !propsRef?.clientRect) return;
              const rect = propsRef.clientRect();
              if (!rect) return;
              // Near the bottom of the window the menu opens upwards, or its rows would be off the screen.
              const below = rect.bottom + 6;
              const fits = below + root.offsetHeight <= window.innerHeight;
              root.style.top = `${fits ? below : Math.max(8, rect.top - 6 - root.offsetHeight)}px`;
              root.style.left = `${rect.left + window.scrollX}px`;
            };

            const rowClass = (index: number) => `${menuRowClass(index === selectedIndex)} flex items-center gap-2`;

            const renderItems = () => {
              if (!root || !propsRef) return;
              const items = propsRef.items as SlashItem[];
              root.innerHTML = "";
              const container = root;
              if (items.length === 0) {
                const empty = document.createElement("div");
                empty.className = "px-[0.55rem] py-[0.45rem] text-sm text-muted-foreground";
                empty.textContent = "No matching commands";
                container.appendChild(empty);
              }
              items.forEach((item, index) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = rowClass(index);
                button.append(createIcon(item.icon, { width: 16, height: 16, "aria-hidden": "true" }), item.title);
                button.addEventListener("mousedown", (event) => {
                  event.preventDefault();
                  propsRef?.command(item);
                });
                // The mouse and the keys share one highlight. A redraw here would scroll the list under the mouse.
                button.addEventListener("pointermove", () => {
                  selectedIndex = index;
                  container.querySelectorAll("button").forEach((row, i) => (row.className = rowClass(i)));
                });
                container.appendChild(button);
                if (index === selectedIndex) button.scrollIntoView({ block: "nearest" });
              });
            };

            return {
              onStart: (props) => {
                propsRef = props;
                selectedIndex = 0;
                root = document.createElement("div");
                root.className =
                  "fixed z-[9999] max-h-[300px] min-w-[220px] max-w-[320px] overflow-auto rounded-[10px] border border-border bg-popover py-1 shadow-lg";
                document.body.appendChild(root);
                renderItems();
                setPosition();
              },
              onUpdate: (props) => {
                propsRef = props;
                selectedIndex = 0;
                renderItems();
                setPosition();
              },
              onKeyDown: (props) => {
                const items = (propsRef?.items ?? []) as SlashItem[];
                if (props.event.key === "Escape") {
                  return false;
                }
                // An open menu keeps Tab from indenting the block it is in.
                if (props.event.key === "Tab") return items.length > 0 || !props.event.shiftKey;
                if (items.length === 0) return false;
                if (props.event.key === "ArrowDown" || props.event.key === "ArrowUp") {
                  selectedIndex = nextSlashIndex(selectedIndex, props.event.key, items.length);
                  renderItems();
                  return true;
                }
                if (props.event.key === "Enter") {
                  propsRef?.command(items[selectedIndex]);
                  return true;
                }
                return false;
              },
              onExit: () => {
                root?.remove();
                root = null;
                propsRef = null;
                selectedIndex = 0;
              },
            };
          },
        }),
      ];
    },
  });
}

// The browser paints nothing on a divider inside a text selection, so each selected divider gets a class.
const SelectedDividers = Extension.create({
  name: "selectedDividers",
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        decorations: ({ doc, selection: { from, to } }) => {
          const marks: Decoration[] = [];
          doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name === "horizontalRule" && pos >= from && pos < to) {
              marks.push(Decoration.node(pos, pos + node.nodeSize, { class: "tiddly-selected" }));
            }
          });
          return DecorationSet.create(doc, marks);
        },
      },
    }),
  ],
});

/** What a Markdown note is made of. */
const markdownContent = (codeBlock: Extensions[number]): Extensions => [
  // Markdown has no underline: the note would lose it on save.
  StarterKit.configure({ codeBlock: false, underline: false, link: false, hardBreak: false }),
  MarkdownHardBreak,
  NoteLink.configure({ openOnClick: false, autolink: true }),
  codeBlock,
  TaskList,
  TaskItem.configure({ nested: true }),
  // As a block of its own, an image is saved on the same line as the block after it.
  MarkdownImage.configure({ inline: true }),
  TableKit.configure({ table: false }),
  MarkdownTable.configure({ resizable: false, renderWrapper: true }),
  Placeholder.configure({ placeholder: "Type '/' for commands" }),
  Markdown.configure({ html: false, tightLists: true, linkify: false, breaks: false }),
  MarkdownSoftBreak,
  SrsMarker,
];

/** Reads Markdown pasted into a wikitext note. No embeds: `{{Title}}` stays as wikitext has it. */
const markdownToHtml = (tiddlerTitle: string) => (text: string) => {
  const reader = new TiptapEditor({ element: null, extensions: markdownContent(orgParts(tiddlerTitle).codeBlock) });
  const html = readPasted(reader.storage, text);
  reader.destroy();
  return html;
};

export const noteExtensions = (tiddlerTitle: string, markdown: boolean, source = ""): Extensions => {
  const org = orgParts(tiddlerTitle);
  return markdown
    ? [
        ...markdownContent(org.codeBlock),
        LosslessMarkdown.configure({ source }),
        PasteMarkdown,
        EmbedBlock,
        PluginWidget,
        SelectedDividers,
        createMissingLinks(true),
        createTypedLinks(true),
        ListNesting,
        CellLines,
        TitleKey,
        createSlashExtension([...SLASH_ITEMS, ...org.slashItems]),
        ...org.shortcuts,
        createCitationExtension(),
        createCitationChipsExtension(),
        EmbedChips,
        KeepTab,
        LinkKey,
      ]
    : [
        StarterKit.configure({ codeBlock: false, code: false, link: { openOnClick: false, autolink: true } }),
        // Tiptap takes every other mark off code. TiddlyWiki has bold code, but no code in a link.
        Code.extend({ excludes: "link" }),
        org.codeBlock,
        TaskList,
        TaskItem.configure({ nested: true }),
        // TiddlyWiki images sit inside a line of text; as a block of its own, an image was not saved.
        NoteImage.configure({ inline: true }),
        TableKit.configure({ table: { resizable: false, renderWrapper: true } }),
        Placeholder.configure({ placeholder: "Type '/' for commands" }),
        ...wikitextExtensions(tiddlerTitle),
        PasteMarkdown.configure({ toHtml: markdownToHtml(tiddlerTitle), keep: WIKITEXT_MARKS }),
        SelectedDividers,
        createMissingLinks(false),
        createTypedLinks(false),
        ListNesting,
        TextOrder,
        CellLines,
        TitleKey,
        createSlashExtension([...WIKITEXT_SLASH_ITEMS, ...org.slashItems]),
        ...org.shortcuts,
        createCitationExtension(),
        createCitationChipsExtension(),
        EmbedChips,
        KeepTab,
        SrsMarker,
        LinkKey,
      ];
};

/** The Markdown serializer escapes `[[Note]]`, which stops it being a link. Code is not escaped, so it stays as it is. */
export const keepWikiLinks = (markdown: string): string =>
  markdown.replace(/\\`|(`+)[^]+?\1|\\\[\\\[([^[\]\n]+?)\\\]\\\]/g, (match, _ticks, link?: string) =>
    link === undefined ? match : `[[${link.replace(/\\([\\*_`~&])/g, "$1")}]]`,
  );

const noteText = (editor: TiptapEditor, markdown: boolean): string =>
  markdown
    ? keepCitations(keepWikiLinks(serializeEditorContent(editor)))
    : serializeDocToWikitext(editor.getJSON() as WikiDocJSON, parseWiki);

/** A note as the rich editor holds it, and the text it saves for that. */
export type RichNote = { content: JSONContent; text: string };

const openNote = (title: string, fields: Record<string, unknown> | undefined): RichNote => {
  const text = String((fields ?? readUnwrittenNote($tw.wiki, title))?.text ?? "");
  const markdown = isMarkdownTiddler(fields);
  const read = (indents: boolean): RichNote => {
    const content = markdown ? text : (parseWikitextToDoc(text, indents) as JSONContent);
    const extensions = noteExtensions(title, markdown, text);
    const editor = new TiptapEditor({ element: null, extensions, content });
    const note = { content: editor.getJSON(), text: noteText(editor, markdown) };
    editor.destroy();
    return note;
  };
  const note = read(true);
  // A note whose wrappers TiddlyWiki reads otherwise saves without some of them. It opens with no indent at all.
  return markdown || note.text === serializeDocToWikitext(note.content as WikiDocJSON) ? note : read(false);
};

/** Undefined when the rich editor would show plugin source, or its first key press would change what TiddlyWiki reads. */
export const readRichNote = (title: string, fields: Record<string, unknown> | undefined): RichNote | undefined => {
  const type = isMarkdownTiddler(fields) ? "text/x-markdown" : "text/vnd.tiddlywiki";
  const parse = (source: string) => $tw.wiki.parseText(type, source).tree;
  const parseInline = (source: string) =>
    $tw.wiki.parseText("text/vnd.tiddlywiki", source, { parseAsInline: true }).tree;
  try {
    const note = openNote(title, fields);
    // A note that does not exist yet has nothing to lose, and TiddlyWiki has nothing to draw.
    if (!fields) return note;
    if (!readsTheSame(String(fields.text ?? ""), note.text, parse)) return undefined;
    // TiddlyWiki draws `[ ]` as text: only the rich editor has a box to tick.
    const hasTasks = JSON.stringify(note.content).includes('"type":"taskItem"');
    return hasTasks || !showsSource(note.content as WikiNodeJSON, parseInline) ? note : undefined;
  } catch {
    return undefined;
  }
};

declare module "@tiptap/core" {
  interface EditorEvents {
    outsideChange: RichNote | undefined;
  }
}

/** For a merge that failed: the outside note, and each block that only the editor holds, after the one it followed. */
function keepBoth(mine: ProseMirrorNode, saved: ProseMirrorNode, theirs: ProseMirrorNode): ProseMirrorNode[] {
  const blocks = [...theirs.children];
  const held = [...saved.children];
  let at = 0;
  for (const block of mine.children) {
    const was = held.findIndex((other) => other.eq(block));
    if (was >= 0) held.splice(was, 1);
    const found = blocks.findIndex((other, i) => i >= at && other.eq(block));
    if (found >= 0) at = found + 1;
    else if (was < 0 && block.content.size) blocks.splice(at++, 0, block);
  }
  return blocks;
}

const wordsOf = (doc: ProseMirrorNode) =>
  new Set(doc.textBetween(0, doc.content.size, " ", " ").match(/[\p{L}\p{N}]+/gu));

/** True when Undo, taken to its end, would remove a word that came from outside. */
function undoRemoves(state: EditorState, saved: ProseMirrorNode, theirs: ProseMirrorNode): boolean {
  const [had, shown] = [wordsOf(saved), wordsOf(state.doc)];
  const added = [...wordsOf(theirs)].filter((word) => !had.has(word) && shown.has(word));
  let undone = state;
  while (added.length && undo(undone, (tr) => (undone = undone.apply(tr))));
  const left = wordsOf(undone.doc);
  return added.some((word) => !left.has(word));
}

/** Puts a note that changed outside into the live editor. Only the changed parts are replaced, so the
 * cursor and the blocks around them stay, and Undo steps over them. `before` is the note as its text read
 * until now. What the live document has on top of that is typing, and it stays. */
export function applyOutside(editor: TiptapEditor, content: JSONContent, before: JSONContent): void {
  const { doc } = editor.state;
  const base = editor.schema.nodeFromJSON(before);
  const next = editor.schema.nodeFromJSON(content);
  let { tr } = editor.state;
  try {
    mergeOutside(tr, base, next);
    // With no typing to keep, the editor shows the note exactly.
    if (ownText(doc, base).eq(base) && !ownText(tr.doc, next).eq(next)) {
      tr.replaceWith(0, tr.doc.content.size, next.content);
    }
    tr.doc.check();
  } catch (error) {
    console.warn("tiddly-editor: kept both versions of a note that could not be merged", error);
    tr = editor.state.tr.replaceWith(0, doc.content.size, keepBoth(doc, base, next));
  }
  if (!tr.docChanged) return;
  editor.view.dispatch(closeHistory(tr.setMeta("addToHistory", false).setMeta("preventUpdate", true)));
  // Some typing cannot be undone without the outside text that now sits in it. Then the history goes.
  if (undoRemoves(editor.state, base, next)) {
    const { selection, plugins } = editor.state;
    editor.view.updateState(EditorState.create({ doc: editor.state.doc, selection, plugins: [...plugins] }));
  }
}

export default function Editor(props: EditorProps) {
  const { tiddlerTitle, tiddler, note, readonly = false, onSave, onOpenNote } = props;
  const [unwritten] = useState(() => (tiddler ? undefined : readUnwrittenNote($tw.wiki, tiddlerTitle)));
  const markdown = isMarkdownTiddler(tiddler?.fields);
  const [opened] = useState(() => note ?? openNote(tiddlerTitle, tiddler?.fields));
  // The text the note holds, and the text the editor last saved or is about to save.
  const stored = useRef(opened.text);
  const lastText = useRef(opened.text);
  const wikiText = () => {
    // A note that did not exist at the start waits under `$:/temp/` until it has text, and again once that goes.
    const fields =
      $tw.wiki.getTiddler(tiddlerTitle)?.fields ?? (unwritten && readUnwrittenNote($tw.wiki, tiddlerTitle));
    return fields && String(fields.text ?? "");
  };
  // The note's text in the wiki, as this editor last saw it.
  const [mountText] = useState(() => {
    const fields = tiddler ? tiddler.fields : unwritten;
    return fields && String(fields.text ?? "");
  });
  const seen = useRef(mountText);
  // The copy last written, and whether this editor has written the note.
  const copy = useRef<{ title: string; text: string }>();
  const wrote = useRef(false);
  /** For typing that has no note to go to without writing over a newer text, or bringing a deleted one back. */
  const keepCopy = (text: string) => {
    // A copy that someone has changed since is theirs now: the typing goes to another.
    const last = copy.current;
    const kept = last && $tw.wiki.getTiddler(last.title)?.fields?.text === last.text;
    const title = kept ? last.title : $tw.wiki.generateNewTitle(`${tiddlerTitle} (unsaved copy)`);
    copy.current = { title, text };
    const type = markdown ? "text/x-markdown" : "text/vnd.tiddlywiki";
    const now = new Date();
    $tw.wiki.addTiddler(new $tw.Tiddler({ title, text, type, created: now, modified: now }));
    showNotice({ text: `“${tiddlerTitle}” changed or was deleted. Your text is in “${title}”.` });
  };
  const saver = useMemo(
    () =>
      createDebouncedSaver((text) => {
        const now = wikiText();
        // Changed outside before the editor was told: the merge goes first.
        if (now !== undefined && now !== seen.current) return "later";
        // Deleted under the editor, which may stay on screen.
        if (now === undefined) return keepCopy(text);
        wrote.current = true;
        stored.current = text;
        onSave?.(text);
        saveText(tiddlerTitle, text, markdown, unwritten);
        seen.current = wikiText();
      }),
    [tiddlerTitle, markdown, onSave, unwritten],
  );
  const [, forceToolbarUpdate] = useState(0);
  // Saves of a merge since the last typing.
  const echoes = useRef(0);

  const editor = useEditor({
    editorProps: {
      handleDOMEvents: noteClickEvents(markdown, onOpenNote),
      // The toolbar sticks over the top of the story, so a caret that moves up must stop below it.
      scrollThreshold: { top: 64, right: 0, bottom: 0, left: 0 },
      scrollMargin: { top: 64, right: 5, bottom: 5, left: 5 },
    },
    editable: !readonly,
    // Not while someone types elsewhere: the Journal adds the new day at midnight.
    autofocus: unwritten && !document.activeElement?.matches("input, textarea, [contenteditable]") ? "end" : false,
    extensions: noteExtensions(tiddlerTitle, markdown, opened.text),
    content: opened.content,
    onUpdate: ({ editor: nextEditor }) => {
      forceToolbarUpdate((n) => n + 1);
      if (readonly) return;
      const text = noteText(nextEditor, markdown);
      // A click can change the document (a last empty line) without changing the text.
      if (text === lastText.current) return;
      lastText.current = text;
      echoes.current = 0;
      saver.schedule(text);
    },
    onSelectionUpdate: () => forceToolbarUpdate((n) => n + 1),
    onCreate: ({ editor }) => {
      // On the Journal page the toolbar sticks over the bottom of the story instead.
      if (!editor.view.dom.closest("[data-toolbar-below]")) return;
      editor.setOptions({
        editorProps: {
          ...editor.options.editorProps,
          scrollThreshold: { top: 64, right: 0, bottom: 72, left: 0 },
          scrollMargin: { top: 64, right: 5, bottom: 72, left: 5 },
        },
      });
    },
  });

  useEffect(() => {
    // Whatever acts on the note must find the text saved: a press outside the text or on a button in it (a
    // button takes no focus in Safari), a shortcut and printing.
    const onPress = ({ target }: Event) => {
      const element = target as Element;
      const inText = editor?.view.dom.contains(element) && !element.closest("button, input[type=checkbox]");
      if (!inText) saver.flush();
    };
    const onShortcut = ({ ctrlKey, metaKey, altKey }: KeyboardEvent) => {
      if ((ctrlKey || metaKey) && !altKey) saver.flush();
    };
    // The page may be going. Chromium has run TiddlyWiki's own unload check by now, which saw nothing to save,
    // and the syncer does not get another turn. So the note is sent from here, and the browser asked to stay.
    const onLeave = (event: Event) => {
      saver.flush();
      const adaptor = $tw.syncer?.syncadaptor;
      const titles = [wrote.current && tiddlerTitle, copy.current?.title];
      const sent = titles.filter((title) => title && adaptor?.sendNow?.(title));
      if (sent.length && event.type === "beforeunload") event.preventDefault();
    };
    const onHidden = () => document.visibilityState === "hidden" && saver.flush();
    const asked = [SAVE_NOW_EVENT, "beforeprint"];
    const leaving = ["beforeunload", "pagehide"];
    for (const name of asked) window.addEventListener(name, saver.flush);
    for (const name of leaving) window.addEventListener(name, onLeave);
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onShortcut, true);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      for (const name of asked) window.removeEventListener(name, saver.flush);
      for (const name of leaving) window.removeEventListener(name, onLeave);
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onShortcut, true);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [saver, editor, tiddlerTitle]);

  // A closed note, or one that needs a new editor: what is held back is written now.
  useEffect(
    () => () => {
      const text = saver.take();
      if (text === undefined) return;
      if (wikiText() === seen.current) {
        saver.schedule(text);
        saver.flush();
      } else if (text !== wikiText()) keepCopy(text);
    },
    [saver],
  );

  useEffect(() => {
    const show = (changed: RichNote | undefined) => {
      // A new editor takes over. What is held back goes to a copy as this one closes.
      if (!changed) return;
      const held = saver.take();
      seen.current = wikiText();
      // Deleted: the editor keeps the whole note, and what was typed goes to a copy.
      if (mountText !== undefined && seen.current === undefined) {
        if (held !== undefined) keepCopy(held);
      } else merge(changed, held !== undefined);
      saver.settle();
    };
    const merge = (changed: RichNote, waiting: boolean) => {
      const type = markdown ? "text/x-markdown" : "text/vnd.tiddlywiki";
      const before = openNote(tiddlerTitle, { text: stored.current, type }).content;
      stored.current = lastText.current = changed.text;
      setSource(editor!, changed.text);
      applyOutside(editor!, changed.content, before);
      if (readonly) return;
      const text = noteText(editor!, markdown);
      // Spaces and empty lines that the note cannot hold are no reason to write: two windows would never stop.
      const words = (source: string) => source.replace(/\s+/g, " ").trim();
      if (text === changed.text || (!waiting && words(text) === words(changed.text))) return;
      // Two windows that cannot agree, as with text that the format cannot hold, would save for ever. After a
      // few rounds with no typing, a window stops when the note already holds all its words.
      const known = new Set(changed.text.match(/[\p{L}\p{N}]+/gu));
      if (++echoes.current > 4 && text.match(/[\p{L}\p{N}]+/gu)?.every((word) => known.has(word))) return;
      // Saved again, so that the note holds both.
      lastText.current = text;
      saver.schedule(text);
    };
    editor?.on("outsideChange", show);
    return () => void editor?.off("outsideChange", show);
  }, [editor, saver, markdown, tiddlerTitle, readonly]);

  if (!editor) return null;

  return (
    <div
      className={`group/editor relative w-full ${readonly ? "" : "mt-[calc(var(--icon-button)+--spacing(5)+2px)]"}`}
      // The focus left the text, or a field of a block in it.
      onBlur={() => saver.flush()}
    >
      {!readonly ? <Toolbar editor={editor} /> : null}
      {!readonly ? <InsertDialog editor={editor} tiddlerTitle={tiddlerTitle} /> : null}
      {!readonly ? <LinkPopover editor={editor} markdown={markdown} onOpenNote={onOpenNote} /> : null}
      <div className="tiddly-note-body">
        {!readonly ? <TableToolbar editor={editor} /> : null}
        <EditorContent
          editor={editor}
          className={`[&>.ProseMirror]:min-h-39 [&>.ProseMirror]:py-3.5 [&_.ProseMirror]:outline-none [&_.ProseMirror]:text-base [&_.ProseMirror]:leading-[1.65] [&_.ProseMirror]:text-foreground [&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left [&_.ProseMirror_p.is-editor-empty:first-child::before]:h-0 [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-muted-foreground [&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)] [&_a:has(.tiddly-missing-link)]:italic [&_a:has(.tiddly-missing-link)]:decoration-dashed [&_.ProseMirror-focused_hr.tiddly-selected]:border-primary [&_.ProseMirror-focused_hr.tiddly-selected]:outline-2 [&_.ProseMirror-focused_hr.tiddly-selected]:outline-primary [&_.ProseMirror-focused_hr.tiddly-selected]:rounded-full [&_.ProseMirror-focused_hr.tiddly-selected]:outline-offset-[-0.5px] [&_.tableWrapper]:my-2 [&_.tableWrapper_table]:my-0 [&_.tableWrapper]:overflow-x-auto [&_.tableWrapper]:overscroll-x-contain [&_.ProseMirror-focused_.ProseMirror-selectednode]:outline-2 [&_.ProseMirror-focused_.ProseMirror-selectednode]:outline-ring [&_.ProseMirror-focused_.ProseMirror-selectednode]:outline-offset-2 [&_.ProseMirror-focused_.ProseMirror-selectednode]:rounded-[8px] [&_.ProseMirror-selectednode:has(>.ring-3)]:outline-0! [&_.selectedCell]:bg-accent [&_.ProseMirror-gapcursor]:after:border-foreground! ${NOTE_STYLES}`}
        />
      </div>
    </div>
  );
}
