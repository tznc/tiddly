import { useEffect, useRef } from "react";

// `$tw.wiki.renderText` always targets `$tw.fakeDocument` and returns a string — not
// useful for mounting a live subtree. The real "parse wikitext, mount live DOM" pattern
// (mirrored from `Wiki.prototype.renderText`'s own internals) is parseText + makeWidget,
// passing the *real* document explicitly, then calling `.render()` on the widget node.
declare const $tw: {
  rootWidget: unknown;
  wiki: {
    parseText(type: string, text: string, options?: Record<string, unknown>): { tree: unknown[] };
    makeWidget(
      parser: unknown,
      options?: Record<string, unknown>,
    ): {
      render(parent: Element, nextSibling: Element | null): void;
      destroy(): void;
    };
  };
};

interface WikitextPreviewProps {
  text: string;
  /** TW parser type to render `text` with. Defaults to wikitext; pass `"text/x-markdown"`
   * to render through TW's bundled Markdown parser instead (rich-text markdown preview). */
  type?: string;
  inline?: boolean;
  className?: string;
  /** Tiddler the text belongs to, set as `currentTiddler` so `{{!!field}}` and Org macros resolve. */
  title?: string;
}

export function WikitextPreview({
  text,
  type = "text/vnd.tiddlywiki",
  inline = false,
  className,
  title,
}: WikitextPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<{ render(parent: Element, nextSibling: Element | null): void; destroy(): void } | null>(
    null,
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    widgetRef.current?.destroy();
    container.innerHTML = "";

    try {
      const parser = $tw.wiki.parseText(type, text, { parseAsInline: inline });
      // Import global procedures and macros, as the page template does, so calls such as
      // <<bibliography>> or <<tag>> work here too.
      parser.tree = [
        {
          type: "importvariables",
          attributes: { filter: { type: "indirect", textReference: "$:/core/config/GlobalImportFilter" } },
          children: parser.tree,
        },
      ];
      const widgetNode = $tw.wiki.makeWidget(parser, {
        document,
        parentWidget: $tw.rootWidget,
        variables: title === undefined ? undefined : { currentTiddler: title },
      });
      widgetNode.render(container, null);
      widgetRef.current = widgetNode;
    } catch (error) {
      // A broken block's wikitext shouldn't take down the whole editor.
      // eslint-disable-next-line no-console
      console.error("WikitextPreview render error", error);
    }

    return () => {
      widgetRef.current?.destroy();
      widgetRef.current = null;
    };
  }, [text, type, inline, title]);

  return <div ref={containerRef} className={className} data-testid="wikitext-preview" />;
}
