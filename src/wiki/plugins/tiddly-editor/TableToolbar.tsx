import type { Editor as TiptapEditor } from "@tiptap/core";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  ArrowUpToLine,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Rows3,
  Columns3,
  TableCellsMerge,
  TableCellsSplit,
  Trash2,
} from "lucide-react";

import { chain } from "./Editor";

interface TableToolbarProps {
  editor: TiptapEditor;
}

type TableButtonDef = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  isDisabled?: (editor: TiptapEditor) => boolean;
  run: (editor: TiptapEditor) => void;
  danger?: boolean;
};

const TABLE_TOOLBAR_GROUPS: TableButtonDef[][] = [
  [
    { id: "row-before", label: "Insert row above", icon: ArrowUpToLine, run: (e) => chain(e).focus().addRowBefore().run() },
    { id: "row-after", label: "Insert row below", icon: ArrowDownToLine, run: (e) => chain(e).focus().addRowAfter().run() },
    {
      id: "delete-row",
      label: "Delete row",
      icon: Rows3,
      isDisabled: (e) => !e.can().deleteRow(),
      run: (e) => chain(e).focus().deleteRow().run(),
    },
  ],
  [
    { id: "col-before", label: "Insert column left", icon: ArrowLeftToLine, run: (e) => chain(e).focus().addColumnBefore().run() },
    { id: "col-after", label: "Insert column right", icon: ArrowRightToLine, run: (e) => chain(e).focus().addColumnAfter().run() },
    {
      id: "delete-col",
      label: "Delete column",
      icon: Columns3,
      isDisabled: (e) => !e.can().deleteColumn(),
      run: (e) => chain(e).focus().deleteColumn().run(),
    },
  ],
  [
    {
      id: "merge-cells",
      label: "Merge cells",
      icon: TableCellsMerge,
      isDisabled: (e) => !e.can().mergeCells(),
      run: (e) => chain(e).focus().mergeCells().run(),
    },
    {
      id: "split-cell",
      label: "Split cell",
      icon: TableCellsSplit,
      isDisabled: (e) => !e.can().splitCell(),
      run: (e) => chain(e).focus().splitCell().run(),
    },
  ],
  [
    {
      id: "delete-table",
      label: "Delete table",
      icon: Trash2,
      danger: true,
      run: (e) => chain(e).focus().deleteTable().run(),
    },
  ],
];

// `editor.isActive("table")` alone isn't enough: ProseMirror always has *some* valid
// selection even when the editor was never focused, and if a tiddler's content happens to
// start with a table, that default selection sits inside it — showing the toolbar on mount
// before the user ever clicked in. Require actual focus, matching real editing intent.
export function isTableToolbarActive(editor: TiptapEditor): boolean {
  return editor.isEditable && editor.isFocused && editor.isActive("table");
}

// Anchors the toolbar to the whole table's bounding box rather than the caret position, so
// it stays put above the table (Google Docs-style) instead of jumping around as the cursor
// moves between cells.
function resolveTableVirtualElement(editor: TiptapEditor): { getBoundingClientRect: () => DOMRect } | null {
  const { $from } = editor.state.selection;
  const domResult = editor.view.domAtPos($from.pos);
  const startNode = domResult.node instanceof HTMLElement ? domResult.node : domResult.node.parentElement;
  const tableEl = startNode?.closest("table") ?? null;
  if (!tableEl) return null;
  return { getBoundingClientRect: () => tableEl.getBoundingClientRect() };
}

export function TableToolbar({ editor }: TableToolbarProps) {
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableToolbar"
      shouldShow={({ editor: bubbleEditor }) => isTableToolbarActive(bubbleEditor)}
      getReferencedVirtualElement={() => resolveTableVirtualElement(editor)}
      options={{ placement: "top", offset: 10 }}
      className="flex items-center gap-0.5 rounded-[10px] border border-[color:rgba(15,14,12,0.07)] bg-white px-1.5 py-1 shadow-[0_0_0_0.5px_rgba(15,14,12,0.05),0_1px_1px_rgba(15,14,12,0.025),0_8px_20px_-8px_rgba(15,14,12,0.18)]"
    >
      {TABLE_TOOLBAR_GROUPS.map((group, groupIndex) => (
        <div
          key={groupIndex}
          className="flex items-center gap-0.5 border-r border-[color:rgba(15,14,12,0.06)] pr-1 last:border-r-0 last:pr-0"
        >
          {group.map(({ id, label, icon: Icon, isDisabled, danger, run }) => {
            const disabled = isDisabled?.(editor) ?? false;
            return (
              <button
                key={id}
                type="button"
                title={label}
                aria-label={label}
                disabled={disabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => run(editor)}
                className={`flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent ${
                  danger ? "text-[#b3261e] hover:bg-[rgba(179,38,30,0.08)]" : "text-[#38362f] hover:bg-[rgba(15,14,12,0.06)]"
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </div>
      ))}
    </BubbleMenu>
  );
}
