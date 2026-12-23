import { useRef, useEffect, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
};

/** New notes are saved as "Untitled" or "Untitled 2" until someone names them. */
const UNNAMED = /^Untitled( \d+)?$/;

/** The empty space above a note's body. Buttons, tags and parts that plugins add are not in it. */
const TITLE_SPACE =
  ".tc-tiddler-frame, .tc-tiddler-title, .tc-titlebar, .tc-tiddler-frame > .tc-reveal, .tc-subtitle, .tc-tags-wrapper";

const TOOLTIP_DELAY_MS = 600;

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

  const shownTitle = () => (UNNAMED.test(getTitle()) ? "" : getTitle());

  const showSavedTitle = () => {
    if (ref.current && ref.current.textContent !== shownTitle()) ref.current.textContent = shownTitle();
  };
  useEffect(showSavedTitle, [tiddlerTitle]);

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
        title.focus();
        window.getSelection()?.selectAllChildren(title);
        window.getSelection()?.collapseToEnd();
      },
      { signal },
    );
    return () => listening.abort();
  }, []);

  const commit = (e: FocusEvent<HTMLDivElement>) => {
    hideTooltip();
    const newTitle = ref.current?.textContent?.trim() ?? "";
    const originalTitle = getTitle();
    if (!newTitle || newTitle === originalTitle) {
      showSavedTitle();
      return;
    }
    const existing = $tw.wiki.getTiddler(tiddlerTitle);
    if (!existing) return;
    // Saving under a title that is taken would overwrite that tiddler.
    if ($tw.wiki.tiddlerExists(newTitle) || $tw.wiki.isShadowTiddler(newTitle)) {
      showSavedTitle();
      return;
    }
    $tw.wiki.addTiddler(new $tw.Tiddler(existing, { title: newTitle }));
    if (tiddlerTitle !== newTitle) {
      $tw.wiki.deleteTiddler(tiddlerTitle);
    }
    // The cursor goes on to the body, unless a control outside the note took it.
    const toBody = !e.relatedTarget || !!noteFrame()?.contains(e.relatedTarget);
    onRenamed(tiddlerTitle, newTitle, toBody);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    hideTooltip();
    if (e.key === "Enter") {
      e.preventDefault();
      noteFrame()?.querySelector<HTMLElement>(".ProseMirror")?.focus();
      // A read-only body does not take the focus.
      ref.current?.blur();
    }
    if (e.key === "Escape") {
      showSavedTitle();
      ref.current?.blur();
    }
  };

  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") showTooltip();
  };

  // Not on enter: a note that is drawn again under a still mouse enters too, and its reader is typing.
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch" && document.activeElement !== ref.current) showTooltip();
  };

  // Browsers leave a <br> behind when the last letter goes, and the placeholder needs an empty field.
  const onInput = () => {
    if (!ref.current?.textContent) ref.current?.replaceChildren();
  };

  return (
    <TooltipProvider>
      <Tooltip open={tooltipOpen} onOpenChange={(open) => open || hideTooltip()}>
        <TooltipTrigger asChild>
          <div
            ref={ref}
            className="tc-title w-full cursor-text whitespace-pre-wrap break-words border-none pb-1 text-[2.25rem] leading-[1.2] font-bold text-foreground outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(aria-placeholder)]"
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-label="Title"
            aria-placeholder={shownTitle() ? "Untitled" : getTitle()}
            onBlur={commit}
            onInput={onInput}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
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
    </TooltipProvider>
  );
}
