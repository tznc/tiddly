/**
 * The inside of the workshop's live preview. The workshop loads the wiki with `?workshop=1` in a
 * sandboxed frame (opaque origin, so no bridge, no disk and no notes). This module then shows
 * only the plugin, and swaps in each edit without booting the wiki again.
 */
import { explainError } from "../tiddly-ui/react-errors";
import { guardFocus, watchWindow } from "./frame-watch";
import { createTick } from "./loop-guard";
import { type FrameMessage, LOG_LEVELS, LOG_TEXT_LIMIT, type LogLevel, type RenderMessage } from "./protocol";

type Fields = Record<string, unknown>;

interface Widget {
  widgetClasses: Record<string, unknown>;
  render(parent: Element, nextSibling: null): void;
  refresh(changes: Record<string, unknown>): void;
  destroy(): void;
  addEventListener(type: string, handler: (event: { navigateTo?: string }) => boolean): void;
}

export interface FrameTw {
  Tiddler: new (fields: Fields) => unknown;
  modules: { execute(title: string): Record<string, unknown> };
  wiki: {
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    tiddlerExists(title: string): boolean;
    getTiddlerText(title: string): string | undefined;
    parseText(type: string, text: string): unknown;
    makeWidget(parser: unknown, options: object): Widget;
    addEventListener(type: "change", handler: (changes: Record<string, { normal?: boolean }>) => void): void;
  };
}

type Compile = (params: string, code: string) => (...values: unknown[]) => void;
type FrameWindow = Window & {
  HTMLElement: typeof HTMLElement;
  EventTarget: typeof EventTarget;
  Node: typeof Node;
  __TIDDLY_HOST__?: Window;
  __TIDDLY_COMPILE__?: Compile;
  __TIDDLY_OPEN_LINK__?: (url: string) => void;
  __workshopTick?: () => void;
  /** Called by the UI kit's error boundary, which keeps a render error from reaching the listeners here. */
  __workshopCrashed?: () => void;
  console: Console;
};

const KIT_TITLE = "$:/plugins/tiddly-ui/kit.js";

/** Titles the wiki itself keeps writing. */
const isNoise = (title: string) => /^\$:\/(state|temp|StoryList|HistoryList)/.test(title);

/** One console argument as text. It must not throw: a plugin can log anything. */
export const describeValue = (value: unknown): string => {
  try {
    if (value instanceof Error) return value.message ? `${value.name}: ${value.message}` : value.name;
    if (value instanceof RegExp) return String(value);
    if (value instanceof Map) return `Map ${JSON.stringify([...value])}`;
    if (value instanceof Set) return `Set ${JSON.stringify([...value])}`;
    return (typeof value === "object" && value !== null && JSON.stringify(value)) || String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
};

const SOURCE_NAME = "plugin.jsx";
const lineIn = (error: unknown) => {
  const line = error instanceof Error && new RegExp(`${SOURCE_NAME}:(\\d+)`).exec(error.stack ?? "")?.[1];
  return line ? Number(line) : null;
};

export const startFrame = (win: FrameWindow, tw: FrameTw) => {
  const { document } = win;
  const host = win.__TIDDLY_HOST__ ?? win.parent;
  const compile: Compile =
    win.__TIDDLY_COMPILE__ ?? ((params, code) => new Function(params, code) as ReturnType<Compile>);
  // The kit too: React reports the errors of a plugin's event handlers from its own code.
  let kit: Record<string, unknown> | null = null;
  // Names the code, so that the stack of an error says where in it the error is.
  const compileNamed: Compile = (params, code) => compile(params, `${code}\n//# sourceURL=${SOURCE_NAME}`);
  /** Lines the browser puts before the code of a function. */
  let linesBefore = 0;
  try {
    compileNamed("", "throw new Error()")();
  } catch (error) {
    linesBefore = (lineIn(error) ?? 1) - 1;
  }
  const load = (title: string) => {
    if (title !== KIT_TITLE) return tw.modules.execute(title);
    const text = win.__TIDDLY_COMPILE__ && tw.wiki.getTiddlerText(title);
    if (!text) return tw.modules.execute(title);
    if (!kit) {
      const module: { exports: Record<string, unknown> } = { exports: {} };
      compile("module,exports,require,$tw", text)(module, module.exports, load, tw);
      kit = module.exports;
    }
    return kit;
  };
  let run = 0;
  let widget: Widget | null = null;
  let packTitles = new Set<string>();
  let notes = new Set<string>();
  let loading = false;
  let firstLine = 1;

  const send = (message: FrameMessage) => host.postMessage(message, "*");
  const log = (level: LogLevel, ...values: unknown[]) => {
    // Before the first run it is the wiki that logs, not the plugin.
    if (run === 0) return;
    const line = values.map(lineIn).find((found) => found !== null);
    const text = explainError(values.map(describeValue).join(" ")).slice(0, LOG_TEXT_LIMIT);
    const own = line ? line - linesBefore - firstLine + 1 : 0;
    send({ type: "tiddly:workshop-log", run, level, text: own > 0 ? `${text} (line ${own})` : text });
  };

  // Only the wiki's own page is hidden: menus and dialogs a plugin opens are added to the body later.
  for (const element of Array.from(document.body.children)) (element as HTMLElement).style.display = "none";
  const page = document.createElement("main");
  page.className = "tc-tiddler-body";
  page.style.padding = "16px";
  document.body.append(page);

  for (const level of LOG_LEVELS) {
    const original = win.console[level].bind(win.console);
    win.console[level] = (...values: unknown[]) => {
      log(level, ...values);
      original(...values);
    };
  }
  // TiddlyWiki covers the page with a red alert for any error. Here the console shows it.
  win.onerror = null;
  win.addEventListener("error", (event) => log("error", event.error ?? event.message));
  win.addEventListener("unhandledrejection", (event) => log("error", event.reason));
  win.reportError = (error) => log("error", error);
  // The sandbox cannot reach the system browser, and the link must not replace the preview.
  win.__TIDDLY_OPEN_LINK__ = (url) => log("info", `Opens ${url} in your browser. The preview stays on this plugin.`);
  win.__workshopTick = createTick(undefined, undefined, () => {
    send({ type: "tiddly:workshop-failed", run, reason: "loop" });
  });
  win.__workshopCrashed = () => send({ type: "tiddly:workshop-failed", run, reason: "crash" });
  const releaseFocus = guardFocus(win);

  const put = (fields: Fields) => tw.wiki.addTiddler(new tw.Tiddler(fields));

  const render = (message: RenderMessage) => {
    widget?.destroy();
    widget = null;
    endOldCode();
    releaseFocus();
    run = message.run;
    firstLine = message.firstLine;
    loading = true;
    page.replaceChildren();
    document.documentElement.classList.toggle("dark", message.dark);
    document.documentElement.dataset.theme = message.dark ? "dark" : "light";

    const inner = (JSON.parse(message.pack.text) as { tiddlers: Record<string, Fields> }).tiddlers;
    for (const title of packTitles) if (!Object.hasOwn(inner, title)) tw.wiki.deleteTiddler(title);
    packTitles = new Set(Object.keys(inner));
    for (const [title, fields] of Object.entries(inner)) {
      if (!fields["module-type"]) put({ ...fields, title });
    }
    if (message.reset) {
      for (const title of notes) tw.wiki.deleteTiddler(title);
      notes = new Set(message.notes.map((fields) => fields.title));
      for (const fields of message.notes) put(fields);
    }

    const exports: Record<string, unknown> = {};
    try {
      const { text } = inner[`${message.pack.title}/widget.js`];
      compileNamed("exports,require,$tw", String(text))(exports, load, tw);
      widget = tw.wiki.makeWidget(
        tw.wiki.parseText("text/vnd.tiddlywiki", `<$${message.widget} ${message.attributes}/>`),
        { document },
      );
      widget.widgetClasses[message.widget] = exports[message.widget];
      widget.addEventListener("tm-navigate", ({ navigateTo }) => {
        log("info", `Opens “${navigateTo}”. The preview stays on this plugin.`);
        return false;
      });
      widget.render(page, null);
    } catch (error) {
      log("error", error);
      const note = document.createElement("p");
      note.setAttribute("role", "alert");
      note.style.color = "var(--destructive)";
      note.textContent = `This plugin did not start. ${explainError(describeValue(error))}`;
      page.replaceChildren(note);
      send({ type: "tiddly:workshop-failed", run, reason: "load" });
    }
    send({ type: "tiddly:workshop-rendered", run });
  };

  tw.wiki.addEventListener("change", (changes) => {
    // The wiki reports changes after the task that made them, so the first report is the render's own.
    for (const [title, { normal }] of Object.entries(changes)) {
      // A plugin cannot change shadow tiddlers: those reports are the wiki reloading its own.
      if (!normal || packTitles.has(title) || isNoise(title)) continue;
      const deleted = !tw.wiki.tiddlerExists(title);
      if (deleted) notes.delete(title);
      else notes.add(title);
      if (!loading) log("info", deleted ? `Deleted “${title}”.` : `Saved “${title}”.`);
    }
    loading = false;
    widget?.refresh(changes);
  });

  win.addEventListener("message", (event) => {
    if (event.source === host && event.data?.type === "tiddly:workshop-render") render(event.data);
  });
  // Last: what is set up above stays when an edit ends the old code.
  const endOldCode = watchWindow(win, (error) => log("error", error));
  send({ type: "tiddly:workshop-ready" });
};
