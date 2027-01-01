import { Component, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Button } from "../components/ui/button";
import { WebLinks } from "./links";
import { PluginAssets } from "./portals";
import { explainError } from "./react-errors";
import { EXPORT_FORMAT_VARIABLE, EXPORT_MARKDOWN_ATTRIBUTE } from "../lib/plugin-export";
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

/** What a component can use to write its part of an exported document. It can read notes, and not change them. */
export type ExportProps = Omit<PluginProps, "wiki"> & { wiki: Pick<PluginWiki, "filter" | "get"> };

export type PluginView = ComponentType<PluginProps> & {
  /** The Markdown that stands for the component in an export. Without it, an export leaves the component out. */
  exportMarkdown?: (props: ExportProps) => string;
};

/** The components being exported now. One whose Markdown holds its own tag must not export itself for ever. */
const exporting = new Set<PluginView>();

declare const $tw: { Tiddler: new (...fields: unknown[]) => unknown };

interface Host extends TwWidget {
  parseTreeNode?: { tag?: string };
  attributes: Record<string, string>;
  wiki: {
    filterTiddlers(filter: string, widget: unknown): string[];
    getTiddler(title: string): { fields: Fields } | undefined;
    parseText(type: string, text: string): unknown;
    makeWidget(parser: unknown, options: object): TwWidget;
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

interface BoundaryProps {
  children: ReactNode;
  /** Counts the times the component was rendered. */
  paint: number;
  /** A new value tries the children again, so that a corrected note brings the plugin back. */
  resetKey: number;
  /** Whether a filter that the component used now finds other notes. */
  hasNewTitles: () => boolean;
  /** How often the component has changed the wiki. */
  writes: () => number;
}

class ErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError = (error: Error) => ({ error });
  // Only the workshop's preview sets this.
  componentDidCatch = () => (window as { __workshopCrashed?: () => void }).__workshopCrashed?.();
  /** `writes()` when the children last started or were last well. */
  start = 0;
  isPressed = false;
  retry = () => {
    this.start = this.props.writes();
    this.setState({ error: null });
  };
  componentDidUpdate({ paint, resetKey }: BoundaryProps) {
    if (!this.state.error) this.isPressed = false;
    if (paint === this.props.paint) return;
    const { writes, hasNewTitles } = this.props;
    if (!this.state.error) this.start = writes();
    // One that wrote and then stopped would write again, and that change would try it again for ever.
    else if (writes() === this.start && (resetKey !== this.props.resetKey || hasNewTitles())) {
      this.isPressed = false;
      this.retry();
    }
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="flex flex-col items-start gap-2 text-sm">
        <span className="text-destructive">This plugin stopped. Fix the note it reads, then try again.</span>
        <Button
          type="button"
          // A failed try draws the button anew, and the focus would be lost.
          autoFocus={this.isPressed}
          onClick={() => {
            this.isPressed = true;
            this.retry();
          }}
        >
          Try again
        </Button>
        <span className="text-muted-foreground">
          {explainError(String(this.state.error.message ?? this.state.error))}
        </span>
      </div>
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
export const widget = (Base: TwWidgetClass, View: PluginView, assetPrefix = ""): TwWidgetClass =>
  class extends Base {
    root: Root | null = null;
    /** The plugin's element in the wiki. */
    node: Element | null = null;

    get host() {
      return this as unknown as Host;
    }

    api: PluginWiki = {
      filter: (filter) => {
        const titles = this.host.wiki.filterTiddlers(filter, this);
        for (const title of titles) this.read.add(title);
        this.found.set(filter, titles.join("\n"));
        return titles;
      },
      get: (title) => {
        this.read.add(title);
        return this.host.wiki.getTiddler(title)?.fields;
      },
      save: (fields) => {
        this.writes += 1;
        const { wiki } = this.host;
        const given = Object.fromEntries(
          Object.entries(fields).map(([name, value]) => [name, fieldValue(name, value)]),
        );
        const existing = wiki.getTiddler(String(given.title));
        wiki.addTiddler(new $tw.Tiddler(wiki.getCreationFields(), existing, given, wiki.getModificationFields()));
      },
      open: (title) => {
        this.writes += 1;
        this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
      },
    };

    assets: Record<string, string> = {};

    readAssets() {
      if (!assetPrefix) return;
      const titles = this.api.filter(`[all[shadows+tiddlers]prefix[${assetPrefix}]]`);
      this.assets = Object.fromEntries(
        titles.map((title) => [title.slice(assetPrefix.length), assetValue(this.api.get(title) ?? {})]),
      );
    }

    paints = 0;
    writes = 0;
    /** The tiddlers that the component asked for, and how often one of them has changed. */
    read = new Set<string>();
    readChanges = 0;
    /** What each filter that the component used has found. */
    found = new Map<string, string>();
    hasNewTitles = () =>
      [...this.found].some(([filter, titles]) => this.host.wiki.filterTiddlers(filter, this).join("\n") !== titles);

    paint() {
      if (!this.node) return;
      this.paints += 1;
      this.root?.render(
        <WebLinks into={this.node}>
          <ErrorBoundary
            paint={this.paints}
            resetKey={this.readChanges}
            hasNewTitles={this.hasNewTitles}
            writes={() => this.writes}
          >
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
      // An export or a PDF is text without a browser, where React cannot run.
      if (page.isTiddlyWikiFakeDom) return this.writeExport(page, parent, nextSibling);
      const node = page.createElement("div");
      parent.insertBefore(node, nextSibling);
      this.domNodes.push(node);
      // The workshop's stylesheets apply only below this.
      if (assetPrefix) node.dataset.pluginAssets = assetPrefix;
      this.node = node;
      // The root is outside the page: WebLinks renders into the element.
      this.root = createRoot(page.createElement("div"));
      this.readAssets();
      this.paint();
    }

    /** Writes what the component gives for an export. */
    writeExport(page: Document, parent: Element, nextSibling: Element | null) {
      if (typeof View.exportMarkdown !== "function" || exporting.has(View)) return;
      exporting.add(View);
      try {
        const { filter, get } = this.api;
        let markdown: string;
        try {
          this.readAssets();
          const props = { wiki: { filter, get }, attributes: { ...this.host.attributes }, assets: this.assets };
          markdown = String(View.exportMarkdown(props) ?? "");
        } catch (error) {
          const tag = `<${this.host.parseTreeNode?.tag ?? "$plugin"}/>`;
          console.warn(`[tiddly-ui] ${tag} could not be exported:`, error);
          markdown = `\`${tag}\` could not be exported.`;
        }
        if (!markdown.trim()) return;
        const node = page.createElement("div");
        if (this.getVariable(EXPORT_FORMAT_VARIABLE) === "markdown") {
          node.setAttribute(EXPORT_MARKDOWN_ATTRIBUTE, "yes");
          node.appendChild(page.createTextNode(markdown));
          parent.insertBefore(node, nextSibling);
          return;
        }
        const { wiki } = this.host;
        const options = { document: page, parentWidget: this };
        wiki.makeWidget(wiki.parseText("text/x-markdown", markdown), options).render(node, null);
        // Without this element and the Markdown renderer's own: a Markdown export writes each `<div>` as `:::`.
        const [first] = node.children;
        const body = node.children.length === 1 && first.getAttribute?.("class") === "markdown" ? first : node;
        for (const child of [...body.children]) parent.insertBefore(child, nextSibling);
      } finally {
        exporting.delete(View);
      }
    }

    refresh(changedTiddlers: Record<string, boolean>) {
      const changed = Object.keys(changedTiddlers);
      if (changed.length === 0) return false;
      if (assetPrefix && changed.some((title) => title.startsWith(assetPrefix))) this.readAssets();
      const before = JSON.stringify(this.host.attributes);
      this.computeAttributes();
      if (changed.some((title) => this.read.has(title)) || JSON.stringify(this.host.attributes) !== before)
        this.readChanges += 1;
      this.paint();
      return false;
    }

    onDestroy() {
      this.root?.unmount();
      this.root = null;
    }
  };
