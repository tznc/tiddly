import { createContext, useContext, useEffect, useRef } from "react";

import { anchorWikitext } from "../anchors";

type WidgetNode = {
  render(parent: Element, nextSibling: Element | null): void;
  refresh(changedTiddlers: Record<string, unknown>): boolean;
  destroy?(): void;
};

declare const $tw: {
  rootWidget: unknown;
  wiki: {
    parseText(type: string, text: string, options?: Record<string, unknown>): unknown;
    makeWidget(parser: unknown, options?: Record<string, unknown>): WidgetNode;
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    removeEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  };
};

/**
 * The TiddlyWiki widget that draws the React tree. Messages only travel up from widget to
 * parent, so a plugin's link opens its page only below the page's navigator.
 */
export const HostWidget = createContext<unknown>(null);

/**
 * Renders the tiddlers user plugins tag for anchor `name`, and keeps them live as tiddlers
 * change. Renders an empty container (hidden by CSS) when nothing is tagged.
 */
export function Anchor({ name, className, as = "div" }: { name: string; className?: string; as?: "div" | "li" }) {
  const containerRef = useRef<HTMLElement | null>(null);
  const host = useContext(HostWidget);

  useEffect(() => {
    const container = containerRef.current;
    // No wiki outside a booted TiddlyWiki (e.g. component tests): render nothing.
    if (!container || typeof $tw === "undefined" || !$tw.wiki) return;
    let widget: WidgetNode | null = null;
    try {
      const parser = $tw.wiki.parseText("text/vnd.tiddlywiki", anchorWikitext(name), { parseAsInline: true });
      widget = $tw.wiki.makeWidget(parser, { document, parentWidget: host ?? $tw.rootWidget });
      widget.render(container, null);
    } catch (error) {
      // A broken user plugin must not take the built-in UI down with it.
      console.error(`[tiddly] anchor ${name} failed to render`, error);
    }
    const onChange = (changes: Record<string, unknown>) => {
      try {
        widget?.refresh(changes);
      } catch (error) {
        console.error(`[tiddly] anchor ${name} failed to refresh`, error);
      }
    };
    $tw.wiki.addEventListener("change", onChange);
    return () => {
      $tw.wiki.removeEventListener("change", onChange);
      widget?.destroy?.();
      container.replaceChildren();
    };
  }, [name, host]);

  const Tag = as;
  return <Tag ref={containerRef as never} className={className} data-tiddly-anchor={name} />;
}
