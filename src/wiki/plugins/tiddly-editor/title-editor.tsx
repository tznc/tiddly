import { useRef, useEffect, type FocusEvent, type KeyboardEvent } from "react";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    relinkTiddler(from: string, to: string, options: Record<string, boolean>): void;
  };
};

interface TitleEditorProps {
  tiddlerTitle: string;
  /** Called after the tiddler is saved under its new title. `toBody`: the cursor belongs in the note's body next. */
  onRenamed: (oldTitle: string, newTitle: string, toBody: boolean) => void;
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
    // Saving under a title that is taken would overwrite that tiddler.
    if ($tw.wiki.tiddlerExists(newTitle) || $tw.wiki.isShadowTiddler(newTitle)) {
      if (ref.current) ref.current.textContent = originalTitle;
      return;
    }
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, { title: newTitle }));
    if (tiddlerTitle !== newTitle) {
      $tw.wiki.deleteTiddler(tiddlerTitle);
    }
    // Runs the relinker modules of plugins. TiddlyWiki's own relinker stays out of tags and lists.
    $tw.wiki.relinkTiddler(tiddlerTitle, newTitle, { dontRenameInTags: true, dontRenameInLists: true });
    // The cursor goes on to the body, unless a control outside the note took it.
    const toBody = !e.relatedTarget || !!noteFrame()?.contains(e.relatedTarget);
    onRenamed(tiddlerTitle, newTitle, toBody);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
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
