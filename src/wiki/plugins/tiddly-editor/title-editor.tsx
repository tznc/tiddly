import {
  useRef,
  useEffect,
  useState,
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { TiptapEditorHTMLElement } from "@tiptap/core";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip";
import { focusNoteText, titleNext } from "../lib/focus-note";
import { followRename } from "../lib/follow-rename";
import { TAG_NOTE_TITLE } from "../shared-utils";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  hooks: { invokeHook(name: string, value: unknown, old: unknown): unknown };
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    relinkTiddler(from: string, to: string, options: Record<string, boolean>): void;
  };
};

/** New notes are saved as "Untitled" or "Untitled 2" until someone names them. */
const UNNAMED = /^Untitled( \d+)?$/;

/** The empty space above a note's body. Buttons, tags and parts that plugins add are not in it. */
const TITLE_SPACE =
  ".tc-tiddler-frame, .tc-tiddler-title, .tc-titlebar, .tc-tiddler-frame > .tc-reveal, .tc-subtitle, .tc-tags-wrapper";

/** The text of a note's body: the rich editor, Org source, or plain source. */
const BODY_EDITOR = ".ProseMirror, .cm-content, .tc-edit-texteditor";

const TOOLTIP_DELAY_MS = 600;

/** A title is one line: each line break, with the space around it, becomes one space. */
const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, " ");

/** Plain text keeps Ctrl/Cmd+B from styling a title. An engine without that value would make the field read-only. */
const editableKind = () => {
  const probe = document.createElement("div");
  probe.setAttribute("contenteditable", "plaintext-only");
  return probe.contentEditable === "plaintext-only" ? "plaintext-only" : true;
};

/** Puts the cursor in the title of the note around `element`, with the whole title selected. */
export function selectTitle(element: Element): boolean {
  const title = element.closest(".tc-tiddler-frame")?.querySelector<HTMLElement>(".tc-title[contenteditable]");
  if (!title) return false;
  title.focus();
  window.getSelection()?.selectAllChildren(title);
  return true;
}

interface TitleEditorProps {
  tiddlerTitle: string;
  /** Called after the tiddler is saved under its new title. `toBody`: the cursor belongs in the note's body next. */
  onRenamed: (oldTitle: string, newTitle: string, toBody: boolean) => void;
}

export function TitleEditor({ tiddlerTitle, onRenamed }: TitleEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [takenTitle, setTakenTitle] = useState("");

  const getTitle = (): string => {
    try {
      const fields = $tw.wiki.getTiddler(tiddlerTitle)?.fields;
      // A draft is saved under its draft.title, not under its own "Draft of" title.
      return ((fields?.["draft.title"] ?? fields?.title) as string) ?? tiddlerTitle;
    } catch {
      return tiddlerTitle;
    }
  };

  const shownTitle = () => (UNNAMED.test(getTitle()) ? "" : getTitle());

  const showSavedTitle = () => {
    if (ref.current && ref.current.textContent !== shownTitle()) ref.current.textContent = shownTitle();
  };
  useEffect(showSavedTitle, [tiddlerTitle]);

  const typedTitle = () => oneLine(ref.current?.textContent ?? "").trim();

  /** Saving under a title that is taken would overwrite that tiddler. */
  const refuseTakenTitle = (): boolean => {
    const newTitle = typedTitle();
    if (!ref.current || !newTitle || newTitle === getTitle()) return false;
    // A draft may keep the title of the note that it is a draft of.
    if (newTitle === $tw.wiki.getTiddler(tiddlerTitle)?.fields["draft.of"]) return false;
    if (!$tw.wiki.tiddlerExists(newTitle) && !$tw.wiki.isShadowTiddler(newTitle)) return false;
    showSavedTitle();
    setTakenTitle(newTitle);
    return true;
  };

  const noteFrame = () => ref.current?.closest(".tc-tiddler-frame");

  const [tooltipOpen, setTooltipOpen] = useState(false);
  const tooltipTimer = useRef(0);
  const showTooltip = () => {
    window.clearTimeout(tooltipTimer.current);
    tooltipTimer.current = window.setTimeout(() => setTooltipOpen(true), TOOLTIP_DELAY_MS);
  };
  const hideTooltip = () => {
    window.clearTimeout(tooltipTimer.current);
    setTooltipOpen(false);
  };
  useEffect(() => () => window.clearTimeout(tooltipTimer.current), []);

  // The title fills its row. A click between that row and the body belongs to the title too.
  useEffect(() => {
    const title = ref.current;
    const note = title?.closest<HTMLElement>(".tc-tiddler-frame");
    if (!title || !note) return;
    const inTitleSpace = ({ target, clientY }: MouseEvent) =>
      (target as Element).matches(TITLE_SPACE) &&
      clientY < (note.querySelector(".tc-tiddler-body")?.getBoundingClientRect().top ?? 0);
    const listening = new AbortController();
    const { signal } = listening;
    note.addEventListener("mousemove", (e) => note.toggleAttribute("data-title-hover", inTitleSpace(e)), { signal });
    note.addEventListener("mouseleave", () => note.removeAttribute("data-title-hover"), { signal });
    note.addEventListener(
      "mousedown",
      (e) => {
        if (e.button !== 0 || !inTitleSpace(e)) return;
        e.preventDefault();
        selectTitle(title);
        window.getSelection()?.collapseToEnd();
      },
      { signal },
    );
    note.addEventListener(
      "keydown",
      (e) => {
        // Lists, tables and open menus use these keys first, and then prevent the default.
        if (e.defaultPrevented || !(e.target as Element).matches(BODY_EDITOR)) return;
        if (e.key === "F10" && e.altKey) {
          e.preventDefault();
          note.querySelector<HTMLElement>("[role=toolbar] button")?.focus();
        }
        if (e.key === "Tab" && e.shiftKey && selectTitle(title)) e.preventDefault();
      },
      { signal },
    );
    return () => listening.abort();
  }, []);

  const commit = (e: FocusEvent<HTMLDivElement>) => {
    hideTooltip();
    const newTitle = typedTitle();
    const originalTitle = getTitle();
    if (!newTitle || newTitle === originalTitle) {
      showSavedTitle();
      return;
    }
    const existing = $tw.wiki.getTiddler(tiddlerTitle);
    if (!existing) return;
    if (refuseTakenTitle()) return;
    if (existing.fields["draft.of"] !== undefined) {
      $tw.wiki.addTiddler(new $tw.Tiddler(existing, { "draft.title": newTitle }));
      return;
    }
    // The hook that wiki.renameTiddler runs, so the note's version history follows.
    const renamed = new $tw.Tiddler(existing, { title: newTitle });
    $tw.wiki.addTiddler($tw.hooks.invokeHook("th-renaming-tiddler", renamed, existing));
    followRename(tiddlerTitle, newTitle);
    if (tiddlerTitle !== newTitle) {
      $tw.wiki.deleteTiddler(tiddlerTitle);
    }
    // Runs the relinker modules of plugins. TiddlyWiki's own relinker stays out of tags and lists.
    $tw.wiki.relinkTiddler(tiddlerTitle, newTitle, { dontRenameInTags: true, dontRenameInLists: true });
    // The rename draws the note again. A click on "Add tag" asks for the cursor in the new field.
    const toTag = !!noteFrame()?.querySelector("[data-add-tag]")?.contains(e.relatedTarget);
    if (toTag) $tw.wiki.addTiddler(new $tw.Tiddler({ title: TAG_NOTE_TITLE, text: newTitle }));
    // The cursor goes on to the body, unless the tag field or a control outside the note took it.
    const toBody = !toTag && (!e.relatedTarget || !!noteFrame()?.contains(e.relatedTarget));
    onRenamed(tiddlerTitle, newTitle, toBody);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    hideTooltip();
    // Japanese, Chinese and Korean typing uses these keys to end a word. Safari marks them with 229 only.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const body = noteFrame()?.querySelector<TiptapEditorHTMLElement>(BODY_EDITOR);
    if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && body)) {
      e.preventDefault();
      if (refuseTakenTitle()) {
        if (ref.current) window.getSelection()?.selectAllChildren(ref.current);
        return;
      }
      // A note without a text editor, such as a board, can name what comes after its title.
      const frame = ref.current?.closest<HTMLElement>(".tc-tiddler-frame");
      const hasNext = !body && !!frame && !!titleNext(frame);
      const nextNote = typedTitle() || getTitle();
      // The rich editor puts its cursor back where it was. A plain focus() goes to the first letter.
      if (body?.editor) {
        const { view } = body.editor;
        view.focus();
        view.dispatch(view.state.tr.scrollIntoView());
      } else body?.focus();
      // A read-only body does not take the focus.
      ref.current?.blur();
      // After the blur: a rename builds the note again, under its new title.
      if (hasNext) focusNoteText(document, nextNote, titleNext);
    }
    if (e.key === "Escape") {
      showSavedTitle();
      ref.current?.blur();
    }
  };

  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    // Shift+Tab in the body selects the title to edit it.
    if (e.key === "Tab" && window.getSelection()?.isCollapsed) showTooltip();
  };

  // Not on enter: a note that is drawn again under a still mouse enters too, and its reader is typing.
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch" && document.activeElement !== ref.current) showTooltip();
  };

  // Browsers leave a <br> behind when the last letter goes, and the placeholder needs an empty field.
  const onInput = () => {
    setTakenTitle("");
    if (!ref.current?.textContent) ref.current?.replaceChildren();
  };

  // The clipboard's formatting and line breaks stay out of the title.
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const text = oneLine(e.clipboardData.getData("text/plain"));
    // insertText keeps undo working. Without it, the text goes in by hand.
    if (!text || document.execCommand?.("insertText", false, text)) return;
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    range.insertNode(document.createTextNode(text));
    selection.collapseToEnd();
    onInput();
  };

  return (
    <TooltipProvider>
      <Tooltip open={tooltipOpen} onOpenChange={(open) => open || hideTooltip()}>
        <TooltipTrigger asChild>
          <div
            ref={ref}
            className="tc-title w-full cursor-text whitespace-pre-wrap break-words border-none pb-1 text-[2.25rem] leading-[1.2] font-bold text-foreground outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(aria-placeholder)]"
            contentEditable={editableKind()}
            suppressContentEditableWarning
            role="textbox"
            aria-label="Title"
            aria-placeholder={shownTitle() ? "Untitled" : getTitle()}
            onBlur={commit}
            onInput={onInput}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
            onPaste={onPaste}
            onPointerMove={onPointerMove}
            onPointerLeave={hideTooltip}
            spellCheck
          >
            {shownTitle()}
          </div>
        </TooltipTrigger>
        <TooltipContent side="top" align="start">
          Click to edit the title
        </TooltipContent>
      </Tooltip>
      {takenTitle && (
        <p role="alert" className="pb-1 text-sm text-destructive">
          “{takenTitle}” is already taken. Choose another title.
        </p>
      )}
    </TooltipProvider>
  );
}
