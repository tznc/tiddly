import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";

interface BubbleMenuProps {
  editor: Editor;
}

interface Pos {
  top: number;
  left: number;
}

export function BubbleMenuBar({ editor }: BubbleMenuProps) {
  const [pos, setPos] = useState<Pos | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const update = () => {
      const { from, to } = editor.state.selection;
      if (from === to || editor.isActive("codeBlock")) {
        setPos(null);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) {
        setPos(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect.width) {
        setPos(null);
        return;
      }
      const menuWidth = containerRef.current?.offsetWidth ?? 220;
      setPos({
        top: rect.top + window.scrollY - 44,
        left: Math.min(rect.left + window.scrollX, window.innerWidth - menuWidth - 8),
      });
    };

    editor.on("selectionUpdate", update);
    editor.on("blur", () => setPos(null));
    return () => {
      editor.off("selectionUpdate", update);
    };
  }, [editor]);

  if (!pos) return null;

  return (
    <div
      ref={containerRef}
      className="ui-editor-bubble"
      style={{ position: "fixed", top: pos.top, left: pos.left, zIndex: 9999 }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className={"ui-editor-bubble-btn" + (editor.isActive("bold") ? " active" : "")}
        onClick={() => editor.chain().focus().toggleBold().run()}
        title="Bold"
      >
        B
      </button>
      <button
        type="button"
        className={"ui-editor-bubble-btn ui-editor-bubble-btn--italic" + (editor.isActive("italic") ? " active" : "")}
        onClick={() => editor.chain().focus().toggleItalic().run()}
        title="Italic"
      >
        I
      </button>
      <button
        type="button"
        className={"ui-editor-bubble-btn ui-editor-bubble-btn--strike" + (editor.isActive("strike") ? " active" : "")}
        onClick={() => editor.chain().focus().toggleStrike().run()}
        title="Strikethrough"
      >
        S
      </button>
      <button
        type="button"
        className={"ui-editor-bubble-btn ui-editor-bubble-btn--code" + (editor.isActive("code") ? " active" : "")}
        onClick={() => editor.chain().focus().toggleCode().run()}
        title="Inline code"
      >
        {"</>"}
      </button>
      <div className="ui-editor-bubble-divider" />
      <button
        type="button"
        className={"ui-editor-bubble-btn" + (editor.isActive("heading", { level: 1 }) ? " active" : "")}
        onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
        title="Heading 1"
      >
        H1
      </button>
      <button
        type="button"
        className={"ui-editor-bubble-btn" + (editor.isActive("heading", { level: 2 }) ? " active" : "")}
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        title="Heading 2"
      >
        H2
      </button>
      <button
        type="button"
        className={"ui-editor-bubble-btn" + (editor.isActive("blockquote") ? " active" : "")}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
        title="Quote"
      >
        "
      </button>
    </div>
  );
}
