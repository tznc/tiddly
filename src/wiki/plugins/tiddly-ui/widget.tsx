import { Component, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TwWidget, TwWidgetClass } from "../lib/tw-widget";

type Fields = Record<string, unknown>;

/** The wiki as a component sees it. */
export interface PluginWiki {
  /** Titles that match a TiddlyWiki filter, such as `[tag[Book]]`. */
  filter: (filter: string) => string[];
  /** The fields of a tiddler, or undefined when there is none. */
  get: (title: string) => Fields | undefined;
  /** Creates a tiddler, or changes only the given fields of an existing one. */
  save: (fields: Fields & { title: string }) => void;
  /** Opens a tiddler. */
  open: (title: string) => void;
}

export interface PluginProps {
  wiki: PluginWiki;
  /** Attributes given where the widget is used, as in `<$user-books tag="Book"/>`. */
  attributes: Record<string, string>;
}

declare const $tw: { Tiddler: new (...fields: unknown[]) => unknown };

interface Host extends TwWidget {
  attributes: Record<string, string>;
  wiki: {
    filterTiddlers(filter: string, widget: unknown): string[];
    getTiddler(title: string): { fields: Fields } | undefined;
    addTiddler(tiddler: unknown): void;
    getCreationFields(): Fields;
    getModificationFields(): Fields;
  };
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError = (error: Error) => ({ error });
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <p role="alert" className="text-sm text-destructive">
        This plugin stopped: {String(this.state.error.message ?? this.state.error)}
      </p>
    );
  }
}

/**
 * Turns a React component into a TiddlyWiki widget class that renders it, renders it again
 * when a tiddler changes, and unmounts it with the widget. `Base` is the core widget class:
 * `require("$:/core/modules/widgets/widget.js").widget`.
 */
export const widget = (Base: TwWidgetClass, View: ComponentType<PluginProps>): TwWidgetClass =>
  class extends Base {
    root: Root | null = null;

    get host() {
      return this as unknown as Host;
    }

    api: PluginWiki = {
      filter: (filter) => this.host.wiki.filterTiddlers(filter, this),
      get: (title) => this.host.wiki.getTiddler(title)?.fields,
      save: (fields) => {
        const { wiki } = this.host;
        const existing = wiki.getTiddler(fields.title);
        wiki.addTiddler(new $tw.Tiddler(wiki.getCreationFields(), existing, fields, wiki.getModificationFields()));
      },
      open: (title) => void this.dispatchEvent({ type: "tm-navigate", navigateTo: title }),
    };

    paint() {
      this.root?.render(
        <ErrorBoundary>
          <View wiki={this.api} attributes={{ ...this.host.attributes }} />
        </ErrorBoundary>,
      );
    }

    render(parent: Element, nextSibling: Element | null) {
      this.parentDomNode = parent;
      this.computeAttributes();
      this.execute();
      const node = document.createElement("div");
      parent.insertBefore(node, nextSibling);
      this.domNodes.push(node);
      this.root = createRoot(node);
      this.paint();
    }

    refresh(changedTiddlers: Record<string, boolean>) {
      if (Object.keys(changedTiddlers).length === 0) return false;
      this.computeAttributes();
      this.paint();
      return false;
    }

    onDestroy() {
      this.root?.unmount();
      this.root = null;
    }
  };
