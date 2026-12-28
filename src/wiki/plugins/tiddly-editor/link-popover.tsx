/** Follows a link from the note being written: Mod+click, or Open in the popover at the caret. */
import { type Editor as TiptapEditor, getMarkRange } from "@tiptap/core";
import { ExternalLink, Pencil, Unlink } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "../components/ui/popover";
import { askFor, removeLink, TOUCH_HEIGHT } from "./insert-dialog";
import { blockControlEvents } from "./wikitext/useBlockFocus";

declare const $tw: {
  utils: {
    isLinkExternal(to: string): boolean;
    decodeURIComponentSafe(text: string): string;
  };
};

type Shell = { __TW_TAURI_BRIDGE__?: { open_url(url: string): void } };

type OpenNote = ((title: string) => void) | undefined;

/** The title of the note that `href` links to. Undefined for a web or mail address. */
export function linkedTitle(href: string, markdown: boolean): string | undefined {
  if ($tw.utils.isLinkExternal(href)) return undefined;
  return markdown ? $tw.utils.decodeURIComponentSafe(href.replace(/^#/, "")) : href;
}

function followLink(href: string, markdown: boolean, onOpenNote: OpenNote): void {
  if (!href) return;
  const title = linkedTitle(href, markdown);
  if (title !== undefined) {
    onOpenNote?.(title);
    return;
  }
  // The wiki frame's sandbox blocks new windows, so the shell opens the page.
  (window as Shell).__TW_TAURI_BRIDGE__?.open_url(href);
}

/** The link under a Ctrl+click or Meta+click. A rendered block inside the note handles its own links. */
function pressedLink(editor: HTMLElement, event: Event): Element | null {
  const { button, ctrlKey, metaKey, target } = event as MouseEvent;
  const link = button === 0 && (ctrlKey || metaKey) ? (target as Element).closest("a[href]") : null;
  const block = link?.closest("[contenteditable=false]");
  return !block || block === editor ? link : null;
}

/** The editor's DOM events, with Mod+click on a link. */
export const noteClickEvents = (markdown: boolean, onOpenNote: OpenNote) => ({
  ...blockControlEvents,
  // ProseMirror would select the paragraph on a Mod press.
  mousedown: (view: { dom: HTMLElement }, event: Event) => {
    if (!pressedLink(view.dom, event)) return blockControlEvents.mousedown(view, event);
    event.preventDefault();
    return true;
  },
  click: (view: { dom: HTMLElement }, event: Event) => {
    const link = pressedLink(view.dom, event);
    if (!link) return false;
    event.preventDefault();
    followLink(link.getAttribute("href")!, markdown, onOpenNote);
    return true;
  },
});

/** The link around the caret. At either end of a link the caret is not in it, so typing after a new link is free. */
function linkAtCaret({ isEditable, isFocused, state, view }: TiptapEditor): Element | null {
  const { empty, from, $from } = state.selection;
  const range = isEditable && isFocused && empty && getMarkRange($from, state.schema.marks.link);
  if (!range || from <= range.from || from >= range.to) return null;
  const { node } = view.domAtPos(from);
  return (node instanceof Element ? node : node.parentElement)?.closest("a") ?? null;
}

export function LinkPopover({
  editor,
  markdown,
  onOpenNote,
}: {
  editor: TiptapEditor;
  markdown: boolean;
  onOpenNote: OpenNote;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [, redraw] = useState(0);
  const anchor = useRef<Element>(null!);
  useEffect(() => {
    const update = () => redraw((n) => n + 1);
    const reopen = () => setDismissed(false);
    // Focus and blur are transactions too.
    editor.on("transaction", update);
    editor.on("selectionUpdate", reopen);
    return () => {
      editor.off("transaction", update);
      editor.off("selectionUpdate", reopen);
    };
  }, [editor]);

  const link = dismissed ? null : linkAtCaret(editor);
  if (!link) return null;
  anchor.current = link;

  const action = `justify-center ${TOUCH_HEIGHT}`;
  return (
    <Popover open>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        aria-label="Link"
        className="flex w-auto gap-1 p-1"
        collisionPadding={8}
        hideWhenDetached
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={() => setDismissed(true)}
        onInteractOutside={(event) => event.preventDefault()}
        // A press on a button must leave the caret, and a phone's keyboard, where they are.
        onMouseDown={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
        // The table toolbar is below its table.
        side={link.closest("table") ? "top" : "bottom"}
      >
        <Button
          className={action}
          onClick={() => {
            editor.commands.blur();
            followLink(link.getAttribute("href")!, markdown, onOpenNote);
          }}
          type="button"
          variant="ghost"
        >
          <ExternalLink aria-hidden />
          Open
        </Button>
        <Button className={action} onClick={() => askFor("link")(editor)} type="button" variant="ghost">
          <Pencil aria-hidden />
          Edit
        </Button>
        <Button
          className={`${action} text-destructive hover:text-destructive`}
          onClick={() => removeLink(editor)}
          type="button"
          variant="ghost"
        >
          <Unlink aria-hidden />
          Remove link
        </Button>
      </PopoverContent>
    </Popover>
  );
}
