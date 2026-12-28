import { useEffect, useRef, useState, type ComponentProps } from "react";
import type { Editor } from "@tiptap/core";
import { flushSync } from "react-dom";

import { WikitextPreview } from "../WikitextPreview";
import { focusBlock } from "../useBlockFocus";

type BlockProps = { editor: Editor; getPos: () => number | undefined };

/** Stands for a block with nothing to see, and opens its fields. */
export function BlockPlaceholder({ editor, getPos, label }: BlockProps & { label: string }) {
  const open = () => focusBlock(editor, getPos);
  return (
    <button
      type="button"
      contentEditable={false}
      disabled={!editor.isEditable}
      // On the press: an open form above closes on it, which would move this button from under the click.
      onMouseDown={(event) => {
        event.preventDefault();
        open();
      }}
      // The keyboard.
      onClick={(event) => {
        event.stopPropagation();
        open();
      }}
      className="min-h-[44px] cursor-text rounded-[8px] text-sm text-muted-foreground outline-none hover:bg-foreground/2 focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
    >
      {label}
    </button>
  );
}

// A picture or drawing that is still loading has no height yet, but is not nothing.
const loading = (preview: HTMLElement) =>
  preview.querySelector(".tiddly-excalidraw-preview:empty") !== null ||
  Array.from(preview.querySelectorAll("img")).some((image) => !image.complete);

// Floated and positioned content does not add to the preview's own height.
const hasHeight = (preview: HTMLElement) =>
  preview.offsetHeight > 0 || Array.from(preview.querySelectorAll("*")).some((el) => el.getBoundingClientRect().height);

/** A block's rendered output, or a placeholder while that output shows nothing. */
export function BlockPreview({
  editor,
  getPos,
  label = "This block shows nothing",
  ...preview
}: BlockProps & { label?: string } & ComponentProps<typeof WikitextPreview>) {
  const box = useRef<HTMLDivElement>(null);
  const [silent, setSilent] = useState(false);

  useEffect(() => {
    const element = box.current?.firstElementChild as HTMLElement | null;
    const Observer = element?.ownerDocument.defaultView?.ResizeObserver;
    if (!element || !Observer) return;
    const check = () => setSilent(!hasHeight(element) && !loading(element));
    // Before the paint, so the text below does not move after the note shows.
    const resized = () => flushSync(check);
    // It reports once on `observe`, after the first layout, and then on each change of size.
    const observer = new Observer(resized);
    observer.observe(element);
    // A picture that fails to load may not change the size.
    element.addEventListener("error", check, true);
    return () => {
      observer.disconnect();
      element.removeEventListener("error", check, true);
    };
  }, []);

  return (
    <div ref={box}>
      <WikitextPreview {...preview} />
      {silent && editor.isEditable && <BlockPlaceholder editor={editor} getPos={getPos} label={label} />}
    </div>
  );
}
