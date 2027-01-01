import { useLayoutEffect, useRef, type ReactElement } from "react";

import { SAVE_NOW_EVENT } from "../lib/save-now";
import type { BoardSource } from "./board-core";
import type { BoardViewProps } from "./board";

interface ColumnDescriptionProps extends BoardSource, Pick<BoardViewProps, "wiki" | "Tiddler" | "renderText"> {
  label: string;
  /** Called while the user types. False when the text is not saved yet. */
  onSave: (text: string) => boolean;
  /**
   * Called when a save is asked for or the page may be going, with what was typed and not saved. A text
   * it returns is what the board holds instead, and the editor takes it.
   */
  onLeave: (event: Event, text: string | undefined) => string | undefined;
  /** Called when the user leaves the editor, also when the board closes, with what was typed and not saved. */
  onDone: (text: string | undefined) => void;
}

const FOCUS_TRIES = 60;
let opened = 0;

/** The part of the page that holds `element`. Menus and dialogs of the editor are in parts of their own. */
const partOf = (element: Node) => [...document.body.children].find((part) => part.contains(element));

/** The note editor on a column's text, which it holds in a temporary note: the editor edits whole notes. */
export function ColumnDescription(props: ColumnDescriptionProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  useLayoutEffect(() => {
    const element = ref.current!;
    const { wiki, Tiddler, renderText, text, type, label } = latest.current;
    let title = "";
    let takeFocus = true;
    let removeEditor: (() => void) | void;
    const read = () => String(wiki.getTiddler(title)?.fields.text ?? "");

    let tries = 0;
    let frame = 0;
    const focus = () => {
      const editor = element.querySelector<HTMLElement>(".ProseMirror");
      // Text that the editor cannot hold is shown with a button that opens its source.
      const target = editor ?? element.querySelector<HTMLElement>(".tiddly-source-button");
      if (!target) {
        if (++tries < FOCUS_TRIES) frame = requestAnimationFrame(focus);
        return;
      }
      editor?.setAttribute("aria-label", label);
      if (!takeFocus) return;
      target.focus();
      if (editor) window.getSelection()?.selectAllChildren(editor);
      if (editor) window.getSelection()?.collapseToEnd();
    };
    const open = (own: string) => {
      // TiddlyWiki never saves a $:/temp/ note.
      title = `$:/temp/tiddly-board/description-${++opened}`;
      wiki.addTiddler(new Tiddler({ title, text: own, ...(type && { type }) }));
      removeEditor = renderText(element, `<$tiddly-editor tiddler="${title}"/>`, "");
      tries = 0;
      focus();
    };
    const close = () => {
      cancelAnimationFrame(frame);
      removeEditor?.();
      element.replaceChildren();
      wiki.deleteTiddler(title);
    };
    open(text);

    // What the board has of the text. Without typing, a newer description from elsewhere stays.
    let saved = read();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.dispatchEvent(new Event(SAVE_NOW_EVENT));
      const value = read();
      latest.current.onDone(value === saved ? undefined : value);
    };
    const onChange = (changes: Record<string, unknown>) => {
      if (!done && title in changes && latest.current.onSave(read())) saved = read();
    };
    // A change event comes too late for a wiki switch or a page that goes, so the text is handed over at once.
    let handing = false;
    const handOver = (event: Event) => {
      if (done || handing) return;
      handing = true;
      // The editor writes what it holds back.
      window.dispatchEvent(new Event(SAVE_NOW_EVENT));
      handing = false;
      const value = read();
      const kept = latest.current.onLeave(event, value === saved ? undefined : value);
      saved = kept ?? value;
      // A new editor shows what the board holds, so a line that is now a card cannot be written again. The old
      // editor cannot be trusted to take the text: it keeps what reads differently as typing.
      if (kept !== undefined) {
        takeFocus = element.contains(document.activeElement);
        close();
        open(kept);
      }
    };
    const isOutside = (target: EventTarget | null) =>
      target instanceof Node && !element.contains(target) && partOf(target) === partOf(element);
    // Closing moves what is below the editor, so a press ends where it began before that.
    let pressed = false;
    const onPress = () => (pressed = true);
    const onRelease = ({ target }: Event) => {
      pressed = false;
      if (isOutside(target)) setTimeout(finish);
    };
    const onFocus = ({ target }: Event) => {
      if (!pressed && isOutside(target)) finish();
    };
    const onKey = (event: KeyboardEvent) => {
      // An input method takes Escape to drop what it is composing.
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      // An open menu, such as the one for "/", and a field in the text take it too.
      if (element.querySelector(".suggestion") || (event.target as Element).matches("input, textarea")) return;
      event.stopPropagation();
      finish();
    };
    wiki.addEventListener("change", onChange);
    const handOverOn = [SAVE_NOW_EVENT, "beforeunload", "pagehide"];
    for (const name of handOverOn) window.addEventListener(name, handOver);
    element.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("pointerup", onRelease, true);
    document.addEventListener("pointercancel", onRelease, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      finish();
      wiki.removeEventListener("change", onChange);
      for (const name of handOverOn) window.removeEventListener(name, handOver);
      element.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("pointerup", onRelease, true);
      document.removeEventListener("pointercancel", onRelease, true);
      document.removeEventListener("focusin", onFocus);
      close();
    };
  }, []);
  return (
    <div
      className="px-1 [&_.ProseMirror]:min-h-16! [&_.ProseMirror]:py-1! [&_.ProseMirror]:text-[14px]!"
      data-column-description
      ref={ref}
    />
  );
}
