import type { Editor as TiptapEditor } from "@tiptap/core";
import { AllSelection, TextSelection } from "@tiptap/pm/state";
import {
  Bold,
  Italic,
  Strikethrough,
  Underline as UnderlineIcon,
  Highlighter,
  Code,
  Link as LinkIcon,
  Image as ImageIcon,
  Table as TableIcon,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  Heading1,
  Heading2,
  Heading3,
  Minus,
  FileSymlink,
  PenTool,
  Undo2,
  Redo2,
} from "lucide-react";

import { chain } from "./Editor";
import { createDrawingTiddler, type DrawingTw, drawingEmbedContent, hideDrawingWhenUnavailable } from "./drawing";

declare const $tw: DrawingTw;

interface ToolbarProps {
  editor: TiptapEditor;
}

type ToolbarButtonDef = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  isActive?: (editor: TiptapEditor) => boolean;
  run: (editor: TiptapEditor) => void;
};

function promptLink(editor: TiptapEditor): void {
  const previousUrl = editor.getAttributes("link").href as string | undefined;
  const url = typeof window !== "undefined" ? window.prompt("Link URL", previousUrl ?? "") : null;
  if (url === null) return;
  if (url === "") {
    chain(editor).focus().extendMarkRange("link").unsetLink().run();
    return;
  }
  chain(editor).focus().extendMarkRange("link").setLink({ href: url }).run();
}

function promptImage(editor: TiptapEditor): void {
  const src = typeof window !== "undefined" ? window.prompt("Image URL") : null;
  if (!src) return;
  const alt = typeof window !== "undefined" ? (window.prompt("Alt text", "") ?? "") : "";
  chain(editor).focus().setImage({ src, alt }).run();
}

function promptAsset(editor: TiptapEditor): void {
  const title = typeof window !== "undefined" ? window.prompt("Tiddler title to embed") : null;
  if (!title) return;
  chain(editor).focus().insertContent(`{{${title}}}`).run();
}

const TOOLBAR_GROUPS: ToolbarButtonDef[][] = [
  [
    { id: "undo", label: "Undo", icon: Undo2, run: (e) => chain(e).focus().undo().run() },
    { id: "redo", label: "Redo", icon: Redo2, run: (e) => chain(e).focus().redo().run() },
  ],
  [
    {
      id: "h1",
      label: "Heading 1",
      icon: Heading1,
      isActive: (e) => e.isActive("heading", { level: 1 }),
      run: (e) => chain(e).focus().toggleHeading({ level: 1 }).run(),
    },
    {
      id: "h2",
      label: "Heading 2",
      icon: Heading2,
      isActive: (e) => e.isActive("heading", { level: 2 }),
      run: (e) => chain(e).focus().toggleHeading({ level: 2 }).run(),
    },
    {
      id: "h3",
      label: "Heading 3",
      icon: Heading3,
      isActive: (e) => e.isActive("heading", { level: 3 }),
      run: (e) => chain(e).focus().toggleHeading({ level: 3 }).run(),
    },
  ],
  [
    {
      id: "bold",
      label: "Bold",
      icon: Bold,
      isActive: (e) => e.isActive("bold"),
      run: (e) => chain(e).focus().toggleBold().run(),
    },
    {
      id: "italic",
      label: "Italic",
      icon: Italic,
      isActive: (e) => e.isActive("italic"),
      run: (e) => chain(e).focus().toggleItalic().run(),
    },
    {
      id: "strike",
      label: "Strikethrough",
      icon: Strikethrough,
      isActive: (e) => e.isActive("strike"),
      run: (e) => chain(e).focus().toggleStrike().run(),
    },
    {
      id: "code",
      label: "Inline Code",
      icon: Code,
      isActive: (e) => e.isActive("code"),
      run: (e) => chain(e).focus().toggleCode().run(),
    },
    {
      id: "underline",
      label: "Underline",
      icon: UnderlineIcon,
      isActive: (e) => e.isActive("underline"),
      run: (e) => chain(e).focus().toggleUnderline().run(),
    },
    {
      id: "highlight",
      label: "Highlight",
      icon: Highlighter,
      isActive: (e) => e.isActive("highlight"),
      run: (e) => chain(e).focus().toggleHighlight().run(),
    },
  ],
  [
    {
      id: "bullet",
      label: "Bullet List",
      icon: List,
      isActive: (e) => e.isActive("bulletList"),
      run: (e) => chain(e).focus().toggleBulletList().run(),
    },
    {
      id: "ordered",
      label: "Numbered List",
      icon: ListOrdered,
      isActive: (e) => e.isActive("orderedList"),
      run: (e) => chain(e).focus().toggleOrderedList().run(),
    },
    {
      id: "task",
      label: "Task List",
      icon: ListChecks,
      isActive: (e) => e.isActive("taskList"),
      run: (e) => chain(e).focus().toggleTaskList().run(),
    },
    {
      id: "quote",
      label: "Quote",
      icon: Quote,
      isActive: (e) => e.isActive("blockquote"),
      run: (e) => chain(e).focus().toggleBlockquote().run(),
    },
  ],
  [
    { id: "link", label: "Link", icon: LinkIcon, isActive: (e) => e.isActive("link"), run: promptLink },
    { id: "image", label: "Image", icon: ImageIcon, run: promptImage },
    {
      id: "table",
      label: "Table",
      icon: TableIcon,
      run: (e) => chain(e).focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
    { id: "asset", label: "Asset / Tiddler Embed", icon: FileSymlink, run: promptAsset },
    {
      id: "drawing",
      label: "Drawing",
      icon: PenTool,
      run: (e) =>
        chain(e)
          .focus()
          .insertContent(drawingEmbedContent(e.schema.nodes, createDrawingTiddler($tw)))
          .run(),
    },
    { id: "hr", label: "Divider", icon: Minus, run: (e) => chain(e).focus().setHorizontalRule().run() },
  ],
];

/**
 * After a heading, list or quote the editor keeps an empty last line, and Select All covers it.
 * Leave that line out, or a button would format it too and could never switch off.
 */
function selectTextOnly({ state, view }: TiptapEditor): void {
  const { doc, selection, tr } = state;
  if (!(selection instanceof AllSelection)) return;
  const last = doc.lastChild;
  const end = doc.childCount > 1 && last?.isTextblock && last.content.size === 0 ? last.nodeSize : 0;
  view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(0), doc.resolve(doc.content.size - end))));
}

export function Toolbar({ editor }: ToolbarProps) {
  // Floats in the editor's top margin: in the flow, it would push the text down between the two clicks of a double-click.
  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      onMouseDown={(event) => event.preventDefault()}
      className="absolute inset-x-0 bottom-full z-10 mb-1 hidden items-center gap-2 rounded-[10px] border border-border bg-card px-2 py-1.5 overflow-x-auto group-focus-within/editor:flex"
    >
      {TOOLBAR_GROUPS.map((group, groupIndex) => (
        <div
          key={groupIndex}
          className="flex items-center gap-0.5 border-r border-border pr-2 last:border-r-0 last:pr-0"
        >
          {hideDrawingWhenUnavailable(group, $tw)
            // Underline/highlight only exist in the wikitext extension set, not the Markdown one.
            .filter(({ id }) => (id === "underline" || id === "highlight" ? Boolean(editor.schema.marks[id]) : true))
            .map(({ id, label, icon: Icon, isActive, run }) => {
              const active = isActive?.(editor) ?? false;
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  onClick={() => {
                    selectTextOnly(editor);
                    run(editor);
                  }}
                  className={`flex h-7 w-7 items-center justify-center rounded-[6px] text-foreground transition-colors hover:bg-foreground/6 ${
                    active ? "bg-foreground/8 text-foreground" : ""
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </button>
              );
            })}
        </div>
      ))}
    </div>
  );
}
