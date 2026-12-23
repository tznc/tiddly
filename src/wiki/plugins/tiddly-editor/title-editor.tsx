import { useRef, useEffect, type KeyboardEvent } from "react";

import { followCanvasRename } from "../tiddly-canvas/canvas-wiki";
import { cardsOf, repointCard } from "../lib/tree-family";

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
  /** Called after the tiddler is saved under its new title. */
  onRenamed: (oldTitle: string, newTitle: string) => void;
}

export function TitleEditor({ tiddlerTitle, onRenamed }: TitleEditorProps) {
  const ref = useRef<HTMLDivElement>(null);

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

  const commit = () => {
    const newTitle = ref.current?.textContent?.trim() ?? "";
    const originalTitle = getTitle();
    if (!newTitle) {
      if (ref.current) ref.current.textContent = originalTitle;
      return;
    }
    const existing = $tw.wiki.getTiddler(tiddlerTitle);
    if (!existing) return;
    if (newTitle === originalTitle) return;
    // Saving under a title that is taken would overwrite that tiddler.
    if ($tw.wiki.tiddlerExists(newTitle) || $tw.wiki.isShadowTiddler(newTitle)) {
      if (ref.current) ref.current.textContent = originalTitle;
      return;
    }
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, { title: newTitle }));
    // A tree's cards name it as their root and parent, so they follow the new title.
    for (const title of cardsOf($tw.wiki, tiddlerTitle)) {
      const card = $tw.wiki.getTiddler(title);
      const pointers = repointCard(card?.fields ?? {}, new Map([[tiddlerTitle, newTitle]]));
      if (Object.keys(pointers).length > 0) $tw.wiki.addTiddler(new $tw.Tiddler(card, pointers));
    }
    followCanvasRename(tiddlerTitle, newTitle);
    if (tiddlerTitle !== newTitle) {
      $tw.wiki.deleteTiddler(tiddlerTitle);
    }
    onRenamed(tiddlerTitle, newTitle);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      ref.current?.blur();
    }
    if (e.key === "Escape") {
      if (ref.current) ref.current.textContent = getTitle();
      ref.current?.blur();
    }
  };

  return (
    <div
      ref={ref}
      className="tc-title w-full cursor-text whitespace-pre-wrap break-words border-none bg-transparent pb-1 text-[2.25rem] leading-[1.2] font-bold text-foreground outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]"
      contentEditable
      suppressContentEditableWarning
      onBlur={commit}
      onKeyDown={onKeyDown}
      data-placeholder="Untitled"
      spellCheck
    >
      {getTitle()}
    </div>
  );
}
