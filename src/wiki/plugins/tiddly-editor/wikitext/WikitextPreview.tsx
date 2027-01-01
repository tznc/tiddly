import { createContext, useContext, useEffect, useRef } from "react";

import { LIBRARY_STATE, STYLE_CONFIG } from "../../tiddly-cite/config";
import type { TwWidget } from "../../lib/tw-widget";
import { drawLikeEditor } from "../drawn";
import { lockReading, READING_CLASSES } from "../reading";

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
      refresh(changedTiddlers: Record<string, unknown>): boolean;
      destroy(): void;
      dispatchEvent(event: Record<string, unknown>): boolean;
    };
    addEventListener?(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    removeEventListener?(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  };
};

/** The TiddlyWiki widget that draws the React tree the previews are in. */
export const PreviewHost = createContext<Pick<TwWidget, "dispatchEvent" | "getVariable"> | null>(null);

interface WikitextPreviewProps {
  text: string;
  /** TW parser type to render `text` with. Defaults to wikitext; pass `"text/x-markdown"`
   * to render through TW's bundled Markdown parser instead (rich-text markdown preview). */
  type?: string;
  inline?: boolean;
  className?: string;
  /** Tiddler the text belongs to, set as `currentTiddler` so `{{!!field}}` and Org macros resolve. */
  title?: string;
  /** A view only for reading: links open, and no other control acts. */
  reading?: boolean;
}

export function WikitextPreview({
  text,
  type = "text/vnd.tiddlywiki",
  inline = false,
  className,
  title,
  reading = false,
}: WikitextPreviewProps) {
  const host = useContext(PreviewHost);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<{ render(parent: Element, nextSibling: Element | null): void; destroy(): void } | null>(
    null,
  );

  useEffect(() => {
    if (reading) lockReading(containerRef.current!);
  }, [reading]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    widgetRef.current?.destroy();
    container.innerHTML = "";
    let onChange: ((changes: Record<string, unknown>) => void) | undefined;
    const stopDrawing = drawLikeEditor(container);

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
      // Messages only travel up, and the story's navigator is above the host but below the root
      // widget. The root stays the parent, so the note's variables do not reach the preview.
      if (host) {
        widgetNode.dispatchEvent = (event) => {
          event.navigateFromTitle ??= host.getVariable("storyTiddler");
          event.tiddlerTitle ??= host.getVariable("currentTiddler");
          return host.dispatchEvent(event);
        };
      }
      widgetNode.render(container, null);
      widgetRef.current = widgetNode;
      // A preview is drawn once. Citations in it must still follow their style and library.
      onChange = (changes) => {
        if (changes[STYLE_CONFIG] || changes[LIBRARY_STATE]) widgetNode.refresh(changes);
      };
      $tw.wiki.addEventListener?.("change", onChange);
    } catch (error) {
      // A broken block's wikitext shouldn't take down the whole editor.
      // eslint-disable-next-line no-console
      console.error("WikitextPreview render error", error);
    }

    return () => {
      if (onChange) $tw.wiki.removeEventListener?.("change", onChange);
      stopDrawing();
      widgetRef.current?.destroy();
      widgetRef.current = null;
    };
  }, [text, type, inline, title, host]);

  // Not editable: a press on a link in editable text puts the cursor in it, which opens the block.
  return (
    <div
      ref={containerRef}
      className={reading ? `${className} ${READING_CLASSES}` : className}
      contentEditable={false}
      data-testid="wikitext-preview"
    />
  );
}
