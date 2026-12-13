import { useRef, useEffect, type KeyboardEvent } from "react";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  rootWidget?: {
    dispatchEvent?: (event: Record<string, unknown>) => void;
  };
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
};

interface TitleEditorProps {
  tiddlerTitle: string;
}

export function TitleEditor({ tiddlerTitle }: TitleEditorProps) {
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
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, { title: newTitle }));
    if (tiddlerTitle !== newTitle) {
      $tw.wiki.deleteTiddler(tiddlerTitle);
    }
    $tw.rootWidget?.dispatchEvent?.({ type: "tm-navigate", navigateTo: newTitle });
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
