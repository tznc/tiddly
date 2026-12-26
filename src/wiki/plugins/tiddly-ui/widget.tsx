import { Component, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { WebLinks } from "./links";
import { PluginAssets } from "./portals";
import { explainError } from "./react-errors";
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
  /** The plugin's files by name: a `src` URL for images and audio, the text of the others. */
  assets: Record<string, string>;
}

declare const $tw: { Tiddler: new (...fields: unknown[]) => unknown };

interface Host extends TwWidget {
  document?: Document & { isTiddlyWikiFakeDom?: boolean };
  parseTreeNode?: { tag?: string };
  attributes: Record<string, string>;
  wiki: {
    filterTiddlers(filter: string, widget: unknown): string[];
    getTiddler(title: string): { fields: Fields } | undefined;
    addTiddler(tiddler: unknown): void;
    getCreationFields(): Fields;
    getModificationFields(): Fields;
  };
}

const isObject = (value: unknown) => Object.prototype.toString.call(value) === "[object Object]";

// TiddlyWiki parses `text` and `title` as strings, the members of `tags` and `list` too, and saves an object as
// "[object Object]". Other numbers and booleans keep their type: as strings, `!false` and `count + 1` go wrong.
const fieldValue = (name: string, value: unknown) => {
  if ((name === "text" || name === "title") && (typeof value === "number" || typeof value === "boolean"))
    return String(value);
  if (name === "text" && value instanceof Date) return value.toISOString();
  if (isObject(value) || (name === "text" && Array.isArray(value))) return JSON.stringify(value);
  if (!Array.isArray(value)) return value;
  const members = value.map((member) => (isObject(member) ? JSON.stringify(member) : member));
  return name === "tags" || name === "list" ? members.filter((member) => member != null).map(String) : members;
};

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError = (error: Error) => ({ error });
  // Only the workshop's preview sets this.
  componentDidCatch = () => (window as { __workshopCrashed?: () => void }).__workshopCrashed?.();
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <p role="alert" className="text-sm text-destructive">
        This plugin stopped: {explainError(String(this.state.error.message ?? this.state.error))}
      </p>
    );
  }
}

const assetValue = ({ type, text }: Fields) =>
  type === "image/svg+xml"
    ? `data:image/svg+xml,${encodeURIComponent(String(text))}`
    : /^(image|audio)\//.test(String(type))
      ? `data:${type};base64,${text}`
      : String(text ?? "");

/**
 * Turns a React component into a TiddlyWiki widget class that renders it, renders it again
 * when a tiddler changes, and unmounts it with the widget. `Base` is the core widget class:
 * `require("$:/core/modules/widgets/widget.js").widget`. Tiddlers whose title starts with
 * `assetPrefix` become the component's `assets`.
 */
export const widget = (Base: TwWidgetClass, View: ComponentType<PluginProps>, assetPrefix = ""): TwWidgetClass =>
  class extends Base {
    root: Root | null = null;
    /** The plugin's element in the wiki. */
    node: Element | null = null;

    get host() {
      return this as unknown as Host;
    }

    api: PluginWiki = {
      filter: (filter) => this.host.wiki.filterTiddlers(filter, this),
      get: (title) => this.host.wiki.getTiddler(title)?.fields,
      save: (fields) => {
        const { wiki } = this.host;
        const given = Object.fromEntries(
          Object.entries(fields).map(([name, value]) => [name, fieldValue(name, value)]),
        );
        const existing = wiki.getTiddler(String(given.title));
        wiki.addTiddler(new $tw.Tiddler(wiki.getCreationFields(), existing, given, wiki.getModificationFields()));
      },
      open: (title) => void this.dispatchEvent({ type: "tm-navigate", navigateTo: title }),
    };

    assets: Record<string, string> = {};

    readAssets() {
      if (!assetPrefix) return;
      const titles = this.api.filter(`[all[shadows+tiddlers]prefix[${assetPrefix}]]`);
      this.assets = Object.fromEntries(
        titles.map((title) => [title.slice(assetPrefix.length), assetValue(this.api.get(title) ?? {})]),
      );
    }

    paint() {
      if (!this.node) return;
      this.root?.render(
        <WebLinks into={this.node}>
          <ErrorBoundary>
            <PluginAssets.Provider value={assetPrefix}>
              <View wiki={this.api} attributes={{ ...this.host.attributes }} assets={this.assets} />
            </PluginAssets.Provider>
          </ErrorBoundary>
        </WebLinks>,
      );
    }

    render(parent: Element, nextSibling: Element | null) {
      this.parentDomNode = parent;
      this.computeAttributes();
      this.execute();
      const page: NonNullable<Host["document"]> = this.host.document ?? document;
      const node = page.createElement("div");
      parent.insertBefore(node, nextSibling);
      this.domNodes.push(node);
      if (page.isTiddlyWikiFakeDom) {
        // An export or a PDF is text without a browser, where React cannot run.
        node.appendChild(
          page.createTextNode(`(<${this.host.parseTreeNode?.tag ?? "$plugin"}/> shows only in Tiddly.)`),
        );
        return;
      }
      // The workshop's stylesheets apply only below this.
      if (assetPrefix) node.dataset.pluginAssets = assetPrefix;
      this.node = node;
      // The root is outside the page: WebLinks renders into the element.
      this.root = createRoot(page.createElement("div"));
      this.readAssets();
      this.paint();
    }

    refresh(changedTiddlers: Record<string, boolean>) {
      const changed = Object.keys(changedTiddlers);
      if (changed.length === 0) return false;
      if (assetPrefix && changed.some((title) => title.startsWith(assetPrefix))) this.readAssets();
      this.computeAttributes();
      this.paint();
      return false;
    }

    onDestroy() {
      this.root?.unmount();
      this.root = null;
    }
  };
