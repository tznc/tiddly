// The names that completion offers, as the open wiki has them, also those of its plugins.
import type { Names } from "./completion-core";

type WidgetClass = { prototype: object };

declare const $tw: {
  rootWidget: { widgetClasses: Record<string, WidgetClass> };
};

const ATTRIBUTE_RE =
  /(?:getAttribute|hasAttribute)\(\s*["']([$\w-]+)["']|\.attributes(?:\.([$\w]+)|\[["']([$\w-]+)["']\])/g;

/** TiddlyWiki keeps no list of a widget's attributes, so this reads them from the code of the widget. */
const widgetAttributes = (widget: WidgetClass | undefined, base: WidgetClass | undefined): string[] => {
  const code: string[] = [];
  for (let part = widget?.prototype; part && part !== base?.prototype; part = Object.getPrototypeOf(part) as object) {
    if (part === Object.prototype) break;
    for (const { value } of Object.values(Object.getOwnPropertyDescriptors(part))) {
      if (typeof value === "function") code.push(String(value));
    }
  }
  const found = [...code.join("\n").matchAll(ATTRIBUTE_RE)].map((match) => match[1] ?? match[2] ?? match[3]);
  return [...new Set(found)].sort();
};

export const readNames = (): Names => {
  const classes = $tw.rootWidget.widgetClasses;
  return {
    widgets: () => Object.keys(classes).sort(),
    attributes: (widget) => widgetAttributes(classes[widget], classes.widget),
  };
};
