import { useEffect, useMemo } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Suggestion from "@tiptap/suggestion";
import { Extension, type Editor as TiptapEditor } from "@tiptap/core";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  };
};

type Tiddler = {
  fields?: Record<string, unknown>;
};

interface EditorProps {
  tiddlerTitle: string;
  tiddler: Tiddler | undefined;
  readonly?: boolean;
}

type SlashItem = {
  title: string;
  run: (editor: TiptapEditor, range: { from: number; to: number }) => void;
};

const SLASH_ITEMS: SlashItem[] = [
  { title: "Text", run: (editor, range) => editor.chain().focus().deleteRange(range).setParagraph().run() },
  { title: "Heading 1", run: (editor, range) => editor.chain().focus().deleteRange(range).toggleHeading({ level: 1 }).run() },
  { title: "Heading 2", run: (editor, range) => editor.chain().focus().deleteRange(range).toggleHeading({ level: 2 }).run() },
  { title: "Bullet List", run: (editor, range) => editor.chain().focus().deleteRange(range).toggleBulletList().run() },
  { title: "Numbered List", run: (editor, range) => editor.chain().focus().deleteRange(range).toggleOrderedList().run() },
  { title: "Task List", run: (editor, range) => editor.chain().focus().deleteRange(range).toggleTaskList().run() },
  { title: "Quote", run: (editor, range) => editor.chain().focus().deleteRange(range).toggleBlockquote().run() },
  { title: "Code Block", run: (editor, range) => editor.chain().focus().deleteRange(range).toggleCodeBlock().run() },
];

function saveText(title: string, text: string): void {
  const existing = $tw.wiki.getTiddler(title);
  if (!existing) return;
  $tw.wiki.addTiddler(new $tw.Tiddler(existing, { text, type: "text/vnd.tiddlywiki" }));
}

function createDebouncedSaver(save: (text: string) => void, delayMs: number): { schedule: (text: string) => void; clear: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingText = "";
  return {
    schedule(text: string) {
      pendingText = text;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        save(pendingText);
      }, delayMs);
    },
    clear() {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
    },
  };
}

function createSlashExtension() {
  return Extension.create({
    name: "slashCommands",
    addProseMirrorPlugins() {
      return [
        Suggestion({
          editor: this.editor,
          char: "/",
          items: ({ query }) =>
            SLASH_ITEMS.filter((item) => item.title.toLowerCase().includes(query.toLowerCase())).slice(0, 8),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: () => {
            let root: HTMLDivElement | null = null;
            let selectedIndex = 0;
            let propsRef: any = null;

            const setPosition = () => {
              if (!root || !propsRef?.clientRect) return;
              const rect = propsRef.clientRect();
              if (!rect) return;
              root.style.top = `${rect.bottom + window.scrollY + 6}px`;
              root.style.left = `${rect.left + window.scrollX}px`;
            };

            const renderItems = () => {
              if (!root || !propsRef) return;
              const items = propsRef.items as SlashItem[];
              root.innerHTML = "";
              const container = root;
              items.forEach((item, index) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className =
                  "w-full cursor-pointer rounded-[6px] bg-transparent px-[0.55rem] py-[0.45rem] text-left text-[#38362f]";
                if (index === selectedIndex) {
                  button.classList.add("bg-[rgba(15,14,12,0.04)]", "text-[#1a1916]");
                }
                button.textContent = item.title;
                button.addEventListener("mousedown", (event) => {
                  event.preventDefault();
                  propsRef.command(item);
                });
                container.appendChild(button);
              });
            };

            return {
              onStart: (props) => {
                propsRef = props;
                selectedIndex = 0;
                root = document.createElement("div");
                root.className =
                  "fixed z-[9999] max-h-[300px] min-w-[220px] max-w-[320px] overflow-auto rounded-[10px] border border-[color:rgba(15,14,12,0.07)] bg-white p-1 shadow-[0_0_0_0.5px_rgba(15,14,12,0.05),0_1px_1px_rgba(15,14,12,0.025),0_4px_14px_-8px_rgba(15,14,12,0.08)]";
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
                if (items.length === 0) return false;
                if (props.event.key === "ArrowDown") {
                  selectedIndex = (selectedIndex + 1) % items.length;
                  renderItems();
                  return true;
                }
                if (props.event.key === "ArrowUp") {
                  selectedIndex = (selectedIndex + items.length - 1) % items.length;
                  renderItems();
                  return true;
                }
                if (props.event.key === "Enter") {
                  propsRef.command(items[selectedIndex]);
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

export default function Editor({ tiddlerTitle, tiddler, readonly = false }: EditorProps) {
  const initialText = String(tiddler?.fields?.text ?? "");
  const saver = useMemo(() => createDebouncedSaver((text) => saveText(tiddlerTitle, text), 180), [tiddlerTitle]);

  const editor = useEditor({
    editable: !readonly,
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: "Type '/' for commands" }),
      createSlashExtension(),
    ],
    content: initialText,
    onUpdate: ({ editor: nextEditor }) => {
      if (readonly) return;
      saver.schedule(nextEditor.getHTML());
    },
  });

  useEffect(() => {
    return () => {
      saver.clear();
    };
  }, [saver]);

  if (!editor) return null;

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="rounded-[10px] border border-[color:rgba(15,14,12,0.07)] bg-white px-4 py-3.5">
        <EditorContent
          editor={editor}
          className="min-h-32 outline-none [&_.ProseMirror]:text-base [&_.ProseMirror]:leading-[1.65] [&_.ProseMirror]:text-[#1a1916] [&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left [&_.ProseMirror_p.is-editor-empty:first-child::before]:h-0 [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-[#a09c92] [&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]"
        />
      </div>
    </div>
  );
}
