import { useRef, useEffect, useState, type FocusEvent, type KeyboardEvent } from "react";

import { followCanvasRename } from "../tiddly-canvas/canvas-wiki";
import { repointStash } from "../lib/stash-notes";
import { cardsOf, repointCard } from "../lib/tree-family";
import { parseStore, serializeStore, TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
};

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
      return (fields?.title as string) ?? tiddlerTitle;
    } catch {
      return tiddlerTitle;
    }
  };

  useEffect(() => {
    const current = getTitle();
    if (ref.current && ref.current.textContent !== current) {
      ref.current.textContent = current;
    }
  }, [tiddlerTitle]);

  /** Saving under a title that is taken would overwrite that tiddler. */
  const refuseTakenTitle = (): boolean => {
    const newTitle = ref.current?.textContent?.trim() ?? "";
    const originalTitle = getTitle();
    if (!ref.current || !newTitle || newTitle === originalTitle) return false;
    if (!$tw.wiki.tiddlerExists(newTitle) && !$tw.wiki.isShadowTiddler(newTitle)) return false;
    ref.current.textContent = originalTitle;
    setTakenTitle(newTitle);
    return true;
  };

  const noteFrame = () => ref.current?.closest(".tc-tiddler-frame");

  const commit = (e: FocusEvent<HTMLDivElement>) => {
    const newTitle = ref.current?.textContent?.trim() ?? "";
    const originalTitle = getTitle();
    if (!newTitle) {
      if (ref.current) ref.current.textContent = originalTitle;
      return;
    }
    const existing = $tw.wiki.getTiddler(tiddlerTitle);
    if (!existing) return;
    if (newTitle === originalTitle) return;
    if (refuseTakenTitle()) return;
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, { title: newTitle }));
    // A tree's cards name it as their root and parent, so they follow the new title.
    const renamed = new Map([[tiddlerTitle, newTitle]]);
    for (const title of cardsOf($tw.wiki, tiddlerTitle)) {
      const card = $tw.wiki.getTiddler(title);
      const pointers = repointCard(card?.fields ?? {}, renamed);
      if (Object.keys(pointers).length > 0) $tw.wiki.addTiddler(new $tw.Tiddler(card, pointers));
    }
    followCanvasRename(tiddlerTitle, newTitle);
    const trash = $tw.wiki.getTiddler(TRASH_STORE_TITLE);
    const stored = serializeStore(parseStore(String(trash?.fields.text ?? "")));
    const repointed = serializeStore(repointStash(parseStore(stored), renamed));
    if (repointed !== stored) $tw.wiki.addTiddler(new $tw.Tiddler(trash, { text: repointed }));
    if (tiddlerTitle !== newTitle) {
      $tw.wiki.deleteTiddler(tiddlerTitle);
    }
    // The cursor goes on to the body, unless a control outside the note took it.
    const toBody = !e.relatedTarget || !!noteFrame()?.contains(e.relatedTarget);
    onRenamed(tiddlerTitle, newTitle, toBody);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (refuseTakenTitle()) {
        if (ref.current) window.getSelection()?.selectAllChildren(ref.current);
        return;
      }
      noteFrame()?.querySelector<HTMLElement>(".ProseMirror")?.focus();
      // A read-only body does not take the focus.
      ref.current?.blur();
    }
    if (e.key === "Escape") {
      if (ref.current) ref.current.textContent = getTitle();
      ref.current?.blur();
    }
  };

  return (
    <>
      <div
        ref={ref}
        className="tc-title w-full cursor-text whitespace-pre-wrap break-words border-none bg-transparent pb-1 text-[2.25rem] leading-[1.2] font-bold text-foreground outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]"
        contentEditable
        suppressContentEditableWarning
        onBlur={commit}
        onInput={() => setTakenTitle("")}
        onKeyDown={onKeyDown}
        data-placeholder="Untitled"
        spellCheck
      >
        {getTitle()}
      </div>
      {takenTitle && (
        <p role="alert" className="pb-1 text-sm text-destructive">
          “{takenTitle}” is already taken. Choose another title.
        </p>
      )}
    </>
  );
}
