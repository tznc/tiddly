/**
 * The inside of the workshop's live preview. The workshop loads the wiki with `?workshop=1` in a
 * sandboxed frame (opaque origin, so no bridge, no disk and no notes). This module then shows
 * only the plugin, and swaps in each edit without booting the wiki again.
 */
import { explainError } from "../tiddly-ui/react-errors";
import { createTick } from "./loop-guard";
import { type FrameMessage, LOG_TEXT_LIMIT, type LogLevel, type RenderMessage } from "./protocol";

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
  __TIDDLY_HOST__?: Window;
  __TIDDLY_COMPILE__?: Compile;
  __workshopTick?: () => void;
  console: Console;
};

const KIT_TITLE = "$:/plugins/tiddly-ui/kit.js";
const LEVELS: LogLevel[] = ["log", "info", "warn", "error"];

/** Titles the wiki itself keeps writing. */
const isNoise = (title: string) => /^\$:\/(state|temp|StoryList|HistoryList)/.test(title);

/** One console argument as text. It must not throw: a plugin can log anything. */
export const describeValue = (value: unknown): string => {
  try {
    if (value instanceof Error) return value.message ? `${value.name}: ${value.message}` : value.name;
    return (typeof value === "object" && value !== null && JSON.stringify(value)) || String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
};

export const startFrame = (win: FrameWindow, tw: FrameTw) => {
  const { document } = win;
  const host = win.__TIDDLY_HOST__ ?? win.parent;
  const compile: Compile =
    win.__TIDDLY_COMPILE__ ?? ((params, code) => new Function(params, code) as ReturnType<Compile>);
  // The kit too: React reports the errors of a plugin's event handlers from its own code.
  let kit: Record<string, unknown> | null = null;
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

  const send = (message: FrameMessage) => host.postMessage(message, "*");
  const log = (level: LogLevel, ...values: unknown[]) => {
    // Before the first run it is the wiki that logs, not the plugin.
    if (run === 0) return;
    send({
      type: "tiddly:workshop-log",
      run,
      level,
      text: explainError(values.map(describeValue).join(" ")).slice(0, LOG_TEXT_LIMIT),
    });
  };

  // Only the wiki's own page is hidden: menus and dialogs a plugin opens are added to the body later.
  for (const element of Array.from(document.body.children)) (element as HTMLElement).style.display = "none";
  const page = document.createElement("main");
  page.className = "tc-tiddler-body";
  page.style.padding = "16px";
  document.body.append(page);

  for (const level of LEVELS) {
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
  win.__workshopTick = createTick();

  const put = (fields: Fields) => tw.wiki.addTiddler(new tw.Tiddler(fields));

  const render = (message: RenderMessage) => {
    run = message.run;
    loading = true;
    widget?.destroy();
    widget = null;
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
      compile("exports,require,$tw", String(text))(exports, load, tw);
      widget = tw.wiki.makeWidget(tw.wiki.parseText("text/vnd.tiddlywiki", `<$${message.widget}/>`), { document });
      widget.widgetClasses[message.widget] = exports[message.widget];
      widget.addEventListener("tm-navigate", ({ navigateTo }) => {
        log("info", `Opens “${navigateTo}”. The preview stays on this plugin.`);
        return false;
      });
      widget.render(page, null);
    } catch (error) {
      log("error", error);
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
  send({ type: "tiddly:workshop-ready" });
};
