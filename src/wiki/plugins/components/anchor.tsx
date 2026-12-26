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

/** Renders wikitext into the returned ref's element, and keeps it live as tiddlers change. */
const useWikitext = (text: string, label: string, parseAsInline: boolean) => {
  const containerRef = useRef<HTMLElement | null>(null);
  const host = useContext(HostWidget);

  useEffect(() => {
    const container = containerRef.current;
    // No wiki outside a booted TiddlyWiki (e.g. component tests): render nothing.
    if (!container || typeof $tw === "undefined" || !$tw.wiki) return;
    let widget: WidgetNode | null = null;
    try {
      const parser = $tw.wiki.parseText("text/vnd.tiddlywiki", text, { parseAsInline });
      widget = $tw.wiki.makeWidget(parser, { document, parentWidget: host ?? $tw.rootWidget });
      widget.render(container, null);
    } catch (error) {
      // A broken user plugin must not take the built-in UI down with it.
      console.error(`[tiddly] ${label} failed to render`, error);
    }
    const onChange = (changes: Record<string, unknown>) => {
      try {
        widget?.refresh(changes);
      } catch (error) {
        console.error(`[tiddly] ${label} failed to refresh`, error);
      }
    };
    $tw.wiki.addEventListener("change", onChange);
    return () => {
      $tw.wiki.removeEventListener("change", onChange);
      widget?.destroy?.();
      container.replaceChildren();
    };
  }, [text, label, parseAsInline, host]);

  return containerRef;
};

/** Block wikitext inside the React tree, such as one of TiddlyWiki's own templates. */
export function Wikitext({ text, label }: { text: string; label: string }) {
  return <div ref={useWikitext(text, label, false) as never} />;
}

/**
 * Renders the tiddlers user plugins tag for anchor `name`, and keeps them live as tiddlers
 * change. Renders an empty container (hidden by CSS) when nothing is tagged.
 */
export function Anchor({ name, className, as = "div" }: { name: string; className?: string; as?: "div" | "li" }) {
  const containerRef = useWikitext(anchorWikitext(name), `anchor ${name}`, true);
  const Tag = as;
  return <Tag ref={containerRef as never} className={className} data-tiddly-anchor={name} />;
}
