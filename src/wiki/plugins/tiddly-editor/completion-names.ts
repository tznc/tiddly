// The names that completion offers, as the open wiki has them: also what its plugins and its own notes define.
import type { Call, Names } from "./completion-core";
import { definedIn } from "./completion-wikitext";

type WidgetClass = { prototype: object };

declare const $tw: {
  macros: Record<string, { params?: { name: string }[] }>;
  rootWidget: { widgetClasses: Record<string, WidgetClass> };
  wiki: {
    filterTiddlers(filter: string): string[];
    getFilterOperators(): Record<string, unknown>;
    getTiddlerText(title: string): string | undefined;
  };
};

/** The widget around the text. Its variables are what a macro call there can see. */
export interface Scope {
  title: string;
  variables?: Record<string, { params?: { name: string }[] }>;
}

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

const once = <T>(read: () => T): (() => T) => {
  let held: { value: T } | undefined;
  return () => (held ??= { value: read() }).value;
};

/** Reads each kind of name at most once: a new set is made each time the menu opens. */
export const readNames = (scope: Scope): Names => {
  const all = once((): Call[] => {
    const calls = new Map<string, Call>();
    const add = (name: string, params: { name: string }[] = []) =>
      calls.has(name) || calls.set(name, { name, params: params.map((param) => param.name) });
    for (const call of definedIn($tw.wiki.getTiddlerText(scope.title) ?? "")) calls.set(call.name, call);
    // `in`: each widget inherits the variables of the one around it.
    for (const name in scope.variables) add(name, scope.variables[name]?.params);
    for (const [name, macro] of Object.entries($tw.macros)) add(name, macro.params);
    return [...calls.values()].sort((a, b) => a.name.localeCompare(b.name));
  });
  // `\widget $name` defines a widget.
  const own = () => all().filter(({ name }) => name.startsWith("$"));
  const classes = $tw.rootWidget.widgetClasses;
  return {
    calls: once(() => all().filter(({ name }) => !name.startsWith("$"))),
    widgets: once(() => [...Object.keys(classes), ...own().map(({ name }) => name.slice(1))].sort()),
    attributes: (widget) =>
      own().find(({ name }) => name === `$${widget}`)?.params ?? widgetAttributes(classes[widget], classes.widget),
    operators: once(() =>
      Object.keys($tw.wiki.getFilterOperators())
        .filter((name) => /^\w/.test(name))
        .sort(),
    ),
    titles: once(() => $tw.wiki.filterTiddlers("[all[tiddlers]!is[system]sort[title]]")),
  };
};
