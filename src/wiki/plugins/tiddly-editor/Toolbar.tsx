import type { Editor as TiptapEditor } from "@tiptap/core";
import type { ResolvedPos } from "@tiptap/pm/model";
import { AllSelection, type EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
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
  Minus,
  FileSymlink,
  PenTool,
  Undo2,
  Redo2,
  ChevronDown,
  Ellipsis,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useIsPhone } from "../hooks/use-mobile";
import { chain } from "./Editor";
import { createDrawingTiddler, type DrawingTw, embedContent, hideDrawingWhenUnavailable } from "./drawing";
import { askFor } from "./insert-dialog";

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

const TOOLBAR_GROUPS: ToolbarButtonDef[][] = [
  [
    { id: "undo", label: "Undo", icon: Undo2, run: (e) => chain(e).focus().undo().run() },
    { id: "redo", label: "Redo", icon: Redo2, run: (e) => chain(e).focus().redo().run() },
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
      id: "quote",
      label: "Quote",
      icon: Quote,
      isActive: (e) => e.isActive("blockquote"),
      run: (e) => chain(e).focus().toggleBlockquote().run(),
    },
  ],
  [
    { id: "link", label: "Link", icon: LinkIcon, isActive: (e) => e.isActive("link"), run: askFor("link") },
    { id: "image", label: "Image", icon: ImageIcon, run: askFor("image") },
    {
      id: "table",
      label: "Table",
      icon: TableIcon,
      run: (e) => chain(e).focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
    { id: "asset", label: "Asset / Tiddler Embed", icon: FileSymlink, run: askFor("embed") },
    {
      id: "drawing",
      label: "Drawing",
      icon: PenTool,
      run: (e) =>
        chain(e)
          .focus()
          .insertContent(embedContent(e, createDrawingTiddler($tw)))
          .run(),
    },
    { id: "hr", label: "Divider", icon: Minus, run: (e) => chain(e).focus().setHorizontalRule().run() },
  ],
];

/**
 * After a heading, list or quote the editor keeps an empty last line, and Select All covers it.
 * Where the text of a Select All ends without it.
 */
function textEnd({ doc }: EditorState): number {
  const last = doc.lastChild;
  const empty = doc.childCount > 1 && last?.isTextblock && last.content.size === 0;
  return doc.content.size - (empty ? last.nodeSize : 0);
}

/** Leave that line out, or a button would format it too and could never switch off. */
function selectTextOnly({ state, view }: TiptapEditor): void {
  const { doc, selection, tr } = state;
  if (!(selection instanceof AllSelection)) return;
  view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(0), doc.resolve(textEnd(state)))));
}

const TEXT_STYLE_CHOICES = ["Normal text", "Heading 1", "Heading 2", "Heading 3"];

/** The style of every block in the selection, which may be one the menu cannot set. */
function textStyle({ state }: TiptapEditor): string {
  const { doc, selection } = state;
  const styles = new Set<string>();
  doc.nodesBetween(selection.from, selection instanceof AllSelection ? textEnd(state) : selection.to, (node) => {
    if (!node.isTextblock) return true;
    const { name } = node.type;
    if (name === "paragraph") styles.add("Normal text");
    else if (name === "heading") styles.add(`Heading ${node.attrs.level}`);
    else styles.add(name === "codeBlock" ? "Code block" : "Other");
    return false;
  });
  if (styles.size > 1) return "Mixed";
  // A selected image or divider has no text style.
  return styles.values().next().value ?? "Other";
}

type ToolbarMenuProps = ToolbarProps & { onHold: (held: boolean) => void };

/** A toolbar button that opens a list of choices, with the current one checked. */
function ToolbarMenu({
  editor,
  onHold,
  label,
  title,
  className,
  face,
  children,
}: ToolbarMenuProps & {
  label: string;
  title: string;
  className: string;
  face: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const leftMenu = useRef(false);
  // For a finger or pen: whether the menu was open as it touched. Radix closes it before the click.
  const wasOpen = useRef<boolean | null>(null);
  const show = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    leftMenu.current = false;
    onHold(true);
  };
  return (
    // Controlled: left to itself, Radix reports the opening only after the menu has taken the focus, and the toolbar
    // would hide and slide in again.
    <DropdownMenu modal={false} open={open} onOpenChange={show}>
      <DropdownMenuTrigger
        ref={triggerRef}
        aria-label={label}
        title={title}
        // Radix opens on pointerdown, so a swipe that scrolls the toolbar opened the menu. Touch opens it on the click.
        onPointerDown={(event) => {
          wasOpen.current = event.pointerType === "mouse" ? null : open;
          if (event.pointerType !== "mouse") event.preventDefault();
        }}
        onClick={() => {
          if (wasOpen.current !== null) show(!wasOpen.current);
          wasOpen.current = null;
        }}
        className={`flex h-(--icon-button) shrink-0 items-center rounded-[6px] text-foreground transition-colors hover:bg-foreground/6 data-[state=open]:bg-foreground/8 ${className}`}
      >
        {face}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        collisionPadding={8}
        onInteractOutside={({ target }) => {
          leftMenu.current = !(target as Element).closest('[role="toolbar"]');
        }}
        // The trigger is no place to return to: the writer goes on in the text, unless they clicked elsewhere.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Another menu of the toolbar has taken over: taking the focus back would close it.
          const toolbar = triggerRef.current?.closest('[role="toolbar"]');
          if (editor.isDestroyed || toolbar?.querySelector('[aria-haspopup="menu"][aria-expanded="true"]')) return;
          if (!leftMenu.current) editor.view.focus();
          onHold(false);
        }}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Choices({
  value,
  choices,
  onChoose,
}: {
  value: string;
  choices: { value: string; icon?: ToolbarButtonDef["icon"] }[];
  onChoose: (value: string) => void;
}) {
  return (
    <DropdownMenuRadioGroup value={value} onValueChange={onChoose}>
      {choices.map(({ value: choice, icon: Icon }) => (
        <DropdownMenuRadioItem key={choice} value={choice}>
          {Icon && <Icon />}
          {choice}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** The style in fewer letters, for the narrow button of a phone. */
const shortStyle = (style: string) =>
  style.replace("Normal text", "Text").replace("Heading ", "H").replace("Code block", "Code");

function TextStyleMenu({ phone, ...props }: ToolbarMenuProps & { phone: boolean }) {
  const { editor } = props;
  const style = textStyle(editor);
  return (
    <ToolbarMenu
      {...props}
      label={`Text style: ${style}`}
      title="Text style"
      // On a phone, a wider button would push Bold under More.
      className={`${phone ? "w-20" : "w-32"} justify-between gap-1 px-2 text-sm whitespace-nowrap`}
      face={
        <>
          {phone ? shortStyle(style) : style}
          <ChevronDown aria-hidden />
        </>
      }
    >
      <Choices
        value={style}
        choices={TEXT_STYLE_CHOICES.map((value) => ({ value }))}
        onChoose={(choice) => {
          // For the style a block already has, setNode lifts it out of its list or quote.
          if (choice === style) return;
          const level = TEXT_STYLE_CHOICES.indexOf(choice);
          selectTextOnly(editor);
          if (level === 0) chain(editor).setParagraph().run();
          else chain(editor).setHeading({ level }).run();
        }}
      />
    </ToolbarMenu>
  );
}

const LIST_CHOICES = [
  { value: "Bullet list", node: "bulletList", icon: List, toggle: (e) => chain(e).toggleBulletList().run() },
  { value: "Numbered list", node: "orderedList", icon: ListOrdered, toggle: (e) => chain(e).toggleOrderedList().run() },
  { value: "Task list", node: "taskList", icon: ListChecks, toggle: (e) => chain(e).toggleTaskList().run() },
] satisfies { value: string; node: string; icon: ToolbarButtonDef["icon"]; toggle: (e: TiptapEditor) => void }[];

/** The innermost list around a position. */
function listAt($pos: ResolvedPos): string {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const list = LIST_CHOICES.find(({ node }) => node === $pos.node(depth).type.name);
    if (list) return list.value;
  }
  return "None";
}

/** The list of every block in the selection. */
function listType({ state }: TiptapEditor): string {
  const { doc, selection } = state;
  const lists = new Set<string>();
  doc.nodesBetween(selection.from, selection instanceof AllSelection ? textEnd(state) : selection.to, (node, pos) => {
    if (!node.isTextblock) return true;
    lists.add(listAt(doc.resolve(pos)));
    return false;
  });
  if (lists.size > 1) return "Mixed";
  return lists.values().next().value ?? listAt(selection.$from);
}

function ListMenu(props: ToolbarMenuProps) {
  const { editor } = props;
  const type = listType(editor);
  const current = LIST_CHOICES.find(({ value }) => value === type);
  const Icon = current?.icon ?? List;
  return (
    <ToolbarMenu
      {...props}
      label={`List: ${type}`}
      title={`List: ${type}`}
      className={`justify-center gap-0.5 px-1.5 ${current ? "bg-foreground/8" : ""}`}
      face={
        <>
          <Icon aria-hidden />
          <ChevronDown aria-hidden />
        </>
      }
    >
      <Choices
        value={type}
        choices={LIST_CHOICES}
        // Each command also switches its own list off, so choosing the current one does that.
        onChoose={(choice) => {
          selectTextOnly(editor);
          LIST_CHOICES.find(({ value }) => value === choice)?.toggle(editor);
        }}
      />
    </ToolbarMenu>
  );
}

/** A phone has no room for the insert commands: they wait here, pinned to the end of the row, which still scrolls. */
function MoreMenu({ buttons, ...props }: ToolbarMenuProps & { buttons: ToolbarButtonDef[] }) {
  const { editor } = props;
  return (
    // The negative margins cover the padding of the bar, and lay this border on the one of the group before.
    <div className="sticky -right-2 -mr-2 -ml-[5px] flex shrink-0 self-stretch border-l border-border bg-card pr-2">
      <ToolbarMenu
        {...props}
        label="More"
        title="More"
        className="w-(--icon-button) justify-center self-center"
        face={<Ellipsis aria-hidden />}
      >
        {buttons.map(({ id, label, icon: Icon, run }) => (
          <DropdownMenuItem
            key={id}
            className="min-h-[44px]"
            disabled={id === "table" && editor.isActive("table")}
            onSelect={() => {
              selectTextOnly(editor);
              run(editor);
            }}
          >
            <Icon />
            {label}
          </DropdownMenuItem>
        ))}
      </ToolbarMenu>
    </div>
  );
}

/**
 * The stuck toolbar lies over the top of the story. While the caret is there, it must let the pointer through, or the
 * second click of a double-click would press a button.
 */
function useCoversCaret(editor: TiptapEditor, bar: React.RefObject<HTMLDivElement | null>): boolean {
  const [covers, setCovers] = useState(false);
  useEffect(() => {
    // The caret follows a press too late: a quick click would let go over the toolbar and be lost.
    let pressed: number | undefined;
    const caret = () => {
      if (pressed !== undefined) return { top: pressed, bottom: pressed };
      if (!editor.isFocused) return undefined;
      const { selection } = editor.state;
      return selection instanceof NodeSelection
        ? (editor.view.nodeDOM(selection.from) as Element).getBoundingClientRect()
        : editor.view.coordsAtPos(selection.head);
    };
    const check = () => {
      const toolbar = bar.current;
      if (!toolbar) return;
      // The sticky box, not the toolbar: the toolbar moves while it slides in.
      // offsetTop: above the box in a note, below it on the Journal page.
      const top = toolbar.parentElement!.getBoundingClientRect().top + toolbar.offsetTop;
      const at = caret();
      setCovers(!!at && at.top < top + toolbar.offsetHeight + 4 && at.bottom > top);
    };
    const press = (event: MouseEvent) => {
      pressed = event.clientY;
      check();
    };
    const release = () => {
      pressed = undefined;
    };
    const dom = editor.view.dom;
    dom.addEventListener("mousedown", press, true);
    window.addEventListener("mouseup", release, true);
    window.addEventListener("scroll", check, true);
    editor.on("focus", check).on("blur", check).on("selectionUpdate", check);
    return () => {
      dom.removeEventListener("mousedown", press, true);
      window.removeEventListener("mouseup", release, true);
      window.removeEventListener("scroll", check, true);
      editor.off("focus", check).off("blur", check).off("selectionUpdate", check);
    };
  }, [editor, bar]);
  return covers;
}

export function Toolbar({ editor }: ToolbarProps) {
  // A toolbar menu is portaled out of the editor, so focus within cannot keep the toolbar open for it.
  const [held, setHeld] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const covers = useCoversCaret(editor, bar);
  const phone = useIsPhone();
  // The last group holds the insert commands.
  const inserts = TOOLBAR_GROUPS[TOOLBAR_GROUPS.length - 1];
  // Floats in the editor's top margin, which is sized to hold it (Editor.tsx): in the flow, it would push the text down
  // between the two clicks of a double-click. Without the focus it stays laid out but invisible, so it can fade and slide
  // out too. `visibility` waits for the end of the way out and flips at once on the way in, or the button that Alt+F10
  // focuses could not take the focus yet.
  // No scrollbar: it would make a narrow toolbar taller than that margin.
  // In a long note the box around it sticks one toolbar height below the top of the story, so the toolbar stays in
  // view. The box has no height, so it moves no text.
  return (
    <div className="sticky top-[calc(var(--icon-button)+18px)] z-10 h-0">
      <div
        ref={bar}
        role="toolbar"
        aria-label="Formatting"
        onMouseDown={(event) => event.preventDefault()}
        className={`absolute inset-x-0 bottom-full mb-1 flex items-center gap-2 max-sm:gap-1 rounded-[10px] border border-border bg-card px-2 py-1.5 overflow-x-auto [scrollbar-width:none] ease-[ease] ${
          held
            ? "translate-y-0 motion-safe:transition-[opacity,translate] motion-safe:duration-150"
            : covers
              ? // Not `invisible`: Alt+F10 must still reach it.
                "pointer-events-none opacity-0 motion-safe:transition-opacity motion-safe:duration-100"
              : "pointer-events-none invisible translate-y-2 opacity-0 motion-safe:transition-[opacity,translate,visibility] motion-safe:duration-100 [[class*='group/editor']:focus-within_&]:pointer-events-auto [[class*='group/editor']:focus-within_&]:visible [[class*='group/editor']:focus-within_&]:translate-y-0 [[class*='group/editor']:focus-within_&]:opacity-100 motion-safe:[[class*='group/editor']:focus-within_&]:transition-[opacity,translate] motion-safe:[[class*='group/editor']:focus-within_&]:duration-150"
        }`}
      >
        <div className="flex items-center border-r border-border pr-2 max-sm:pr-1">
          <TextStyleMenu editor={editor} onHold={setHeld} phone={phone} />
        </div>
        {(phone ? TOOLBAR_GROUPS.slice(0, -1) : TOOLBAR_GROUPS).map((group, groupIndex) => (
          <div
            key={groupIndex}
            className="flex items-center gap-0.5 border-r border-border pr-2 max-sm:pr-1 last:border-r-0 last:pr-0"
          >
            {group[0].id === "quote" && <ListMenu editor={editor} onHold={setHeld} />}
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
                    // A cell holds no table.
                    disabled={id === "table" && editor.isActive("table")}
                    onClick={() => {
                      selectTextOnly(editor);
                      run(editor);
                    }}
                    className={`flex size-(--icon-button) items-center justify-center rounded-[6px] text-foreground transition-colors hover:bg-foreground/6 disabled:opacity-40 ${
                      active ? "bg-foreground/8 text-foreground" : ""
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </button>
                );
              })}
          </div>
        ))}
        {phone && <MoreMenu editor={editor} onHold={setHeld} buttons={hideDrawingWhenUnavailable(inserts, $tw)} />}
      </div>
    </div>
  );
}
