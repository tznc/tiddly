/**
 * The Journal page for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-app-journal/journal.js` (module-type: widget).
 */
import { createRoot, type Root } from "react-dom/client";
import type { TwRequire, TwWidget } from "../lib/tw-widget";
import { formatDayKeyLocal } from "../tiddly-calendar/calendar-core";
import { type Journal, JOURNAL_VIEW_TITLE, type JournalTw, prepareEntry, readJournal } from "./journal-core";
import { discardUnwrittenNote, readUnwrittenNote } from "../unwritten-note";
import { JournalPage } from "./journal-page";

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: JournalTw & {
  browser?: boolean;
  wiki: {
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    getTiddlerList(title: string): string[];
    isShadowTiddler(title: string): boolean;
    makeTranscludeWidget(title: string, options: Record<string, unknown>): TwWidget;
  };
  hooks: { addHook(name: string, hook: (event: { navigateTo?: string }) => unknown): void };
};

const EDITOR_TITLE = "$:/plugins/tiddly-app-editor/ViewTemplateBody";
/** The page's old title, and the state that used to open it. Other plugins may still use them. */
const OLD_VIEW_TITLE = "$:/plugins/tiddly-app-inbox/ui/JournalView";
const OLD_MODE_TITLE = "$:/state/tiddly-ui/journal-mode";
const STORY_TITLE = "$:/StoryList";
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class JournalPageWidget extends BaseWidget {
  private root: Root | null = null;
  private today = "";
  /** When the page first showed this day. A title with a time keeps it while the entry is still empty. */
  private since = new Date();
  private clock: ReturnType<typeof setInterval> | undefined;
  private entries = new Set<TwWidget>();
  private prepared = new Set<string>();

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.update();
    // Timers stop while a computer sleeps, so the window's focus also checks for a new day.
    this.clock = setInterval(this.checkDay, 30_000);
    window.addEventListener("focus", this.checkDay);
  }

  private checkDay = (): void => {
    if (formatDayKeyLocal(new Date()) !== this.today) this.update();
  };

  private update(): void {
    const now = new Date();
    if (formatDayKeyLocal(now) !== this.today) this.since = now;
    this.today = formatDayKeyLocal(now);
    const journal = readJournal($tw, this.since);
    this.prepare(journal, this.today);
    this.root?.render(
      <JournalPage
        journal={journal}
        today={this.today}
        writeEntry={$tw.wiki.isShadowTiddler(EDITOR_TITLE) ? undefined : this.writeEntry}
        mountEntry={this.mountEntry}
        openNote={this.openNote}
        prepareDay={this.prepareDay}
      />,
    );
  }

  private prepare(journal: Journal, day: string): void {
    prepareEntry($tw, journal, day);
    this.prepared.add(journal.entryOf(day));
  }

  /** Renders a note's body as the story does, so every type of note shows and edits as usual. */
  private mountEntry = (container: HTMLElement, title: string): (() => void) => {
    const entry = $tw.wiki.makeTranscludeWidget("$:/plugins/tiddly-app-journal/ui/Entry", {
      document,
      parentWidget: this,
      variables: { entry: title },
    });
    entry.render(container, null);
    this.entries.add(entry);
    return () => {
      this.entries.delete(entry);
      entry.destroy?.();
      container.replaceChildren();
    };
  };

  private prepareDay = (day: string): void => this.prepare(readJournal($tw, this.since), day);

  private writeEntry = (day: string): void => {
    const entry = readUnwrittenNote($tw.wiki, readJournal($tw, this.since).entryOf(day));
    this.dispatchEvent({ type: "tm-new-tiddler", paramObject: entry });
  };

  private openNote = (title: string): void => {
    this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  };

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (Object.keys(changedTiddlers).some((title) => !/^\$:\/(temp|state)\//.test(title))) this.update();
    for (const entry of this.entries) entry.refresh(changedTiddlers);
    return false;
  }

  onDestroy(): void {
    clearInterval(this.clock);
    window.removeEventListener("focus", this.checkDay);
    this.root?.unmount();
    this.root = null;
    for (const title of this.prepared) discardUnwrittenNote($tw.wiki, title);
  }
}

if ($tw.browser) {
  exports["tiddly-journal-page"] = JournalPageWidget;
  // The name that this page's widget had in tiddly-shell.
  exports["tiddly-journal-manager"] = JournalPageWidget;

  $tw.hooks.addHook("th-navigating", (event) => {
    // A link on the page to a blank entry stays on the page, where that entry is.
    if (event?.navigateTo === OLD_VIEW_TITLE || readUnwrittenNote($tw.wiki, event?.navigateTo ?? "")) {
      event.navigateTo = JOURNAL_VIEW_TITLE;
    }
    if (!event?.navigateTo || event.navigateTo === JOURNAL_VIEW_TITLE) return event;
    const story = $tw.wiki.getTiddlerList(STORY_TITLE);
    if (story.includes(JOURNAL_VIEW_TITLE)) {
      const list = story.filter((title) => title !== JOURNAL_VIEW_TITLE);
      $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(STORY_TITLE), { title: STORY_TITLE, list }));
    }
    return event;
  });

  $tw.wiki.addEventListener("change", (changes) => {
    if (!changes[OLD_MODE_TITLE] || $tw.wiki.getTiddlerText(OLD_MODE_TITLE, "").trim() !== "yes") return;
    $tw.wiki.deleteTiddler(OLD_MODE_TITLE);
    window.dispatchEvent(new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title: JOURNAL_VIEW_TITLE } }));
  });
}
