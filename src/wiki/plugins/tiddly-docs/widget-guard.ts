/**
 * A document is built with TiddlyWiki's fake DOM. A widget that needs a browser throws there, for example
 * when it inserts a real node, and would fail the whole export. While a document is built, such a widget
 * is named instead. TiddlyWiki's own widgets are left alone, so their errors still show.
 */
import type { TwWidgetClass } from "../lib/tw-widget";

declare const $tw: {
  modules: { forEachModuleOfType(type: string, each: (title: string, exports: object) => void): void };
  utils: { TranscludeRecursionError: new () => Error };
};

type Root = { constructor: unknown; widgetClasses: Record<string, unknown> };

/** Widgets that are only controls, which a document loses nothing without, and a user's plugins, which say what they export. */
const LEFT_OUT = /^user-|(-button|-cmdk|-share|-presence|-editing)$/;

const plainName = (widget: string): string =>
  widget
    .replace(/^tiddly-/, "")
    .replace(/-widget$/, "")
    .replace(/-/g, " ")
    .replace(/\b(ai|pdf|srs)\b/g, (word) => word.toUpperCase())
    .replace(/^./, (first) => first.toUpperCase());

type Rendering = InstanceType<TwWidgetClass> & {
  document: Document;
  parseTreeNode: { isBlock?: boolean };
  makeChildWidgets(): void;
  renderChildren(parent: Element, nextSibling: Element | null): void;
};

const guard = (name: string, Widget: TwWidgetClass): TwWidgetClass =>
  class extends Widget {
    render(parent: Element, nextSibling: Element | null): void {
      const fake = parent as unknown as { children: unknown[] };
      const before = new Set(fake.children);
      try {
        super.render(parent, nextSibling);
      } catch (error) {
        if (error instanceof $tw.utils.TranscludeRecursionError) throw error;
        console.warn(`[tiddly-docs] <$${name}> left out of the document:`, error);
        // What the widget wrote before it failed goes too.
        for (let i = fake.children.length - 1; i >= 0; i--) {
          if (!before.has(fake.children[i])) fake.children.splice(i, 1);
        }
        const self = this as unknown as Rendering;
        self.parentDomNode = parent;
        if (!LEFT_OUT.test(name)) {
          const note = self.document.createElement("em");
          note.textContent = `(${plainName(name)} widget: not included in this export)`;
          const line = self.parseTreeNode.isBlock ? self.document.createElement("p") : null;
          line?.appendChild(note);
          parent.insertBefore(line ?? note, nextSibling);
        }
        // The text in the widget's body is the writer's, so it stays.
        self.makeChildWidgets();
        self.renderChildren(parent, nextSibling);
      }
    }
  };

/** Runs `build` with each widget that is not TiddlyWiki's own guarded. */
export const withGuardedWidgets = <T>(root: Root, build: () => T): T => {
  const core = new Set<string>();
  $tw.modules.forEachModuleOfType("widget", (title, exports) => {
    if (title.startsWith("$:/core/")) Object.keys(exports).forEach((name) => core.add(name));
  });
  const classes = root.widgetClasses;
  const live = Object.entries(classes).filter(([name]) => !core.has(name));
  for (const [name, Widget] of live) {
    // A widget module can export a helper by mistake, which cannot be built as a widget.
    const isWidget = typeof (Widget as TwWidgetClass | undefined)?.prototype?.render === "function";
    classes[name] = guard(
      name,
      isWidget
        ? (Widget as TwWidgetClass)
        : class extends (root.constructor as TwWidgetClass) {
            render(): void {
              throw new Error("not a widget");
            }
          },
    );
  }
  try {
    return build();
  } finally {
    for (const [name, Widget] of live) classes[name] = Widget;
  }
};
