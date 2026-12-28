import { useContext, useLayoutEffect, useRef, type ReactElement } from "react";

import { HostWidget } from "../components/anchor";

declare const $tw: {
  wiki: {
    makeTranscludeWidget(
      title: string,
      options: Record<string, unknown>,
    ): {
      render(parent: Element, nextSibling: null): void;
      refresh(changes: Record<string, unknown>): void;
      destroy?(): void;
    };
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    removeEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  };
};

// The page's styles take the marks off lists and headings. Lists as in the note editor.
const VIEW_CLASS = [
  "overflow-x-auto break-words [&_img]:max-w-full",
  "[&_:is(p,ul,ol,pre,table,blockquote,h1,h2,h3,h4,h5,h6)]:my-1.5 [&_li_:is(ul,ol)]:my-0",
  "[&_:is(ul,ol)]:pl-5 [&_ul]:list-disc [&_ul_ul]:list-[circle] [&_ol]:list-decimal",
  "[&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_h1]:text-[16px] [&_h2]:text-[14.5px]",
  "[&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-2",
  "[&_:is(td,th)]:border [&_:is(td,th)]:border-border [&_:is(td,th)]:px-1.5",
  "[&_*:first-child]:mt-0 [&_*:last-child]:mb-0",
].join(" ");

type Above = { treeRoot?: string; parentWidget?: Above };

/** Whether a board of this tree is further up. Drawing it again inside itself would never end. */
export function shownAbove(widget: Above, rootTitle: string): boolean {
  for (let above = widget.parentWidget; above; above = above.parentWidget) {
    if (above.treeRoot === rootTitle) return true;
  }
  return false;
}

/** A card's text as the note view shows it. */
export function CardView({ title }: { title: string }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const host = useContext(HostWidget);

  // Before the board lines up its columns, which needs the cards' heights.
  useLayoutEffect(() => {
    const element = ref.current as HTMLDivElement;
    // Below the board's widget, so links open in its story and an embed of the card itself is caught.
    const view = $tw.wiki.makeTranscludeWidget(title, {
      document,
      parentWidget: host,
      parseAsInline: false,
      variables: { currentTiddler: title },
    });
    view.render(element, null);
    const refresh = (changes: Record<string, unknown>) => view.refresh(changes);
    $tw.wiki.addEventListener("change", refresh);
    return () => {
      $tw.wiki.removeEventListener("change", refresh);
      view.destroy?.();
      element.replaceChildren();
    };
  }, [title, host]);

  return <div ref={ref} data-card-view className={VIEW_CLASS} />;
}
