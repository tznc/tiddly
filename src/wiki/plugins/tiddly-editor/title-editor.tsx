import { useRef, useEffect, type KeyboardEvent } from "react";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  };
};

interface TitleEditorProps {
  /** The draft tiddler title. draft.title field holds the displayed title. */
  draftTitle: string;
}

export function TitleEditor({ draftTitle }: TitleEditorProps) {
  const ref = useRef<HTMLDivElement>(null);

  const getDraftTitle = (): string => {
    try {
      const fields = $tw.wiki.getTiddler(draftTitle)?.fields;
      return (fields?.["draft.title"] as string) ?? draftTitle;
    } catch {
      return draftTitle;
    }
  };

  useEffect(() => {
    const current = getDraftTitle();
    if (ref.current && ref.current.textContent !== current) {
      ref.current.textContent = current;
    }
  }, [draftTitle]);

  const commit = () => {
    const newTitle = ref.current?.textContent?.trim() ?? "";
    const originalTitle = getDraftTitle();
    if (!newTitle) {
      if (ref.current) ref.current.textContent = originalTitle;
      return;
    }
    const existing = $tw.wiki.getTiddler(draftTitle);
    if (!existing) return;
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, { "draft.title": newTitle }));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      ref.current?.blur();
    }
    if (e.key === "Escape") {
      if (ref.current) ref.current.textContent = getDraftTitle();
      ref.current?.blur();
    }
  };

  return (
    <div
      ref={ref}
      className="ui-editor-title"
      contentEditable
      suppressContentEditableWarning
      onBlur={commit}
      onKeyDown={onKeyDown}
      data-placeholder="Untitled"
      spellCheck
    >
      {getDraftTitle()}
    </div>
  );
}
